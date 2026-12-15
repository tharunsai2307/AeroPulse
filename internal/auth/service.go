package auth

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/aeropulse/drone-telemetry-engine/internal/cache"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"
)

var (
	ErrInvalidCredentials = errors.New("invalid username or password")
	ErrUnauthorized       = errors.New("unauthorized")
	ErrUserExists         = errors.New("username or email already exists")
)

// User represents an authenticated AeroPulse operator.
type User struct {
	ID        int64     `json:"id"`
	Username  string    `json:"username"`
	Email     string    `json:"email"`
	Role      string    `json:"role"`
	CreatedAt time.Time `json:"created_at"`
}

// Claims represents the HS256 JWT payload.
type Claims struct {
	JTI      string `json:"jti"`
	Sub      int64  `json:"sub"`
	Username string `json:"username"`
	Email    string `json:"email"`
	Role     string `json:"role"`
	Exp      int64  `json:"exp"`
	Iat      int64  `json:"iat"`
}

// AuthResult is returned on successful login or registration.
type AuthResult struct {
	Token     string `json:"token"`
	ExpiresAt string `json:"expires_at"`
	User      User   `json:"user"`
}

// Service handles user registration, bcrypt login, and Redis-backed JWT sessions.
type Service struct {
	pool   *pgxpool.Pool
	cache  *cache.Store
	secret []byte
	ttl    time.Duration
}

// NewService creates an authentication service.
func NewService(pool *pgxpool.Pool, cacheStore *cache.Store, secret string, ttl time.Duration) *Service {
	return &Service{
		pool:   pool,
		cache:  cacheStore,
		secret: []byte(secret),
		ttl:    ttl,
	}
}

// EnsureDefaultUser seeds a default operator account if none exists.
func (s *Service) EnsureDefaultUser(ctx context.Context, username, password string) error {
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return fmt.Errorf("hash default password: %w", err)
	}
	_, err = s.pool.Exec(ctx, `
		INSERT INTO users (username, email, password_hash, role)
		VALUES ($1, $2, $3, 'admin')
		ON CONFLICT (username) DO NOTHING
	`, username, username+"@aeropulse.local", string(hash))
	return err
}

// Register creates a new operator account and issues a JWT.
func (s *Service) Register(ctx context.Context, username, email, password string) (AuthResult, error) {
	username = strings.TrimSpace(username)
	email = strings.TrimSpace(strings.ToLower(email))
	if len(username) < 3 || len(password) < 6 || !strings.Contains(email, "@") {
		return AuthResult{}, errors.New("username (>=3 chars), valid email, and password (>=6 chars) are required")
	}

	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return AuthResult{}, fmt.Errorf("hash password: %w", err)
	}

	var u User
	err = s.pool.QueryRow(ctx, `
		INSERT INTO users (username, email, password_hash, role)
		VALUES ($1, $2, $3, 'operator')
		RETURNING id, username, email, role, created_at
	`, username, email, string(hash)).Scan(&u.ID, &u.Username, &u.Email, &u.Role, &u.CreatedAt)
	if err != nil {
		if strings.Contains(err.Error(), "duplicate key") || strings.Contains(err.Error(), "23505") {
			return AuthResult{}, ErrUserExists
		}
		return AuthResult{}, fmt.Errorf("insert user: %w", err)
	}

	return s.issueToken(ctx, u)
}

// Login verifies credentials against PostgreSQL bcrypt hash and issues a JWT.
func (s *Service) Login(ctx context.Context, identifier, password string) (AuthResult, error) {
	identifier = strings.TrimSpace(identifier)
	if identifier == "" || password == "" {
		return AuthResult{}, ErrInvalidCredentials
	}

	var u User
	var hash string
	err := s.pool.QueryRow(ctx, `
		SELECT id, username, email, password_hash, role, created_at
		FROM users
		WHERE username = $1 OR LOWER(email) = LOWER($1)
	`, identifier).Scan(&u.ID, &u.Username, &u.Email, &hash, &u.Role, &u.CreatedAt)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return AuthResult{}, ErrInvalidCredentials
		}
		return AuthResult{}, fmt.Errorf("query user: %w", err)
	}

	if err := bcrypt.CompareHashAndPassword([]byte(hash), []byte(password)); err != nil {
		return AuthResult{}, ErrInvalidCredentials
	}

	return s.issueToken(ctx, u)
}

// VerifyToken validates the JWT signature, expiration, and Redis session state.
func (s *Service) VerifyToken(ctx context.Context, token string) (Claims, error) {
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return Claims{}, ErrUnauthorized
	}

	signingInput := parts[0] + "." + parts[1]
	mac := hmac.New(sha256.New, s.secret)
	_, _ = mac.Write([]byte(signingInput))
	expectedSig := mac.Sum(nil)

	gotSig, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil || !hmac.Equal(gotSig, expectedSig) {
		return Claims{}, ErrUnauthorized
	}

	payloadBytes, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return Claims{}, ErrUnauthorized
	}

	var claims Claims
	if err := json.Unmarshal(payloadBytes, &claims); err != nil {
		return Claims{}, ErrUnauthorized
	}

	if time.Now().UTC().Unix() > claims.Exp {
		return Claims{}, ErrUnauthorized
	}

	if s.cache != nil {
		ok, err := s.cache.HasSession(ctx, claims.JTI)
		if err == nil && !ok {
			return Claims{}, ErrUnauthorized
		}
	}

	return claims, nil
}

// Logout revokes the token's session ID in Redis.
func (s *Service) Logout(ctx context.Context, token string) error {
	claims, err := s.VerifyToken(ctx, token)
	if err != nil {
		return nil
	}
	if s.cache != nil {
		return s.cache.DeleteSession(ctx, claims.JTI)
	}
	return nil
}

func (s *Service) issueToken(ctx context.Context, u User) (AuthResult, error) {
	now := time.Now().UTC()
	exp := now.Add(s.ttl)
	jti := randomJTI()

	claims := Claims{
		JTI:      jti,
		Sub:      u.ID,
		Username: u.Username,
		Email:    u.Email,
		Role:     u.Role,
		Exp:      exp.Unix(),
		Iat:      now.Unix(),
	}

	headerJSON, _ := json.Marshal(map[string]string{"alg": "HS256", "typ": "JWT"})
	payloadJSON, _ := json.Marshal(claims)

	h := base64.RawURLEncoding.EncodeToString(headerJSON)
	p := base64.RawURLEncoding.EncodeToString(payloadJSON)
	signingInput := h + "." + p

	mac := hmac.New(sha256.New, s.secret)
	_, _ = mac.Write([]byte(signingInput))
	sig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))

	if s.cache != nil {
		if err := s.cache.SetSession(ctx, jti, u.Username, s.ttl); err != nil {
			return AuthResult{}, fmt.Errorf("store session in redis: %w", err)
		}
	}

	return AuthResult{
		Token:     signingInput + "." + sig,
		ExpiresAt: exp.Format(time.RFC3339),
		User:      u,
	}, nil
}

func randomJTI() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}
