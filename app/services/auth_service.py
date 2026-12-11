from datetime import datetime, timezone
from fastapi import HTTPException, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from app.core import security
from app.core.config import settings
from app.models.refresh_token import RefreshToken
from app.models.user import User
from app.schemas.auth import TokenResponse, UserCreate, UserResponse


_dummy_hash: str | None = None


def _dummy_password_hash() -> str:
    global _dummy_hash
    if _dummy_hash is None:
        _dummy_hash = security.hash_password("talkdoc-timing-dummy-password")
    return _dummy_hash


def _issue_session_tokens(
    db: Session,
    user: User,
    now: datetime | None = None,
) -> TokenResponse:
    current_time = now or datetime.now(timezone.utc)
    db.query(RefreshToken).filter(
        RefreshToken.user_id == user.id,
        RefreshToken.expires_at < current_time,
    ).delete(synchronize_session=False)

    access_token = security.create_access_token(user.id)
    raw_refresh_token = security.generate_refresh_token()
    token_hash = security.hash_refresh_token(raw_refresh_token)

    refresh_token_record = RefreshToken(
        user_id=user.id,
        token=token_hash,
        expires_at=security.refresh_token_expiry(),
        is_revoked=False,
    )
    db.add(refresh_token_record)
    db.commit()

    return TokenResponse(
        access_token=access_token,
        refresh_token=raw_refresh_token,
        token_type="bearer",
        expires_in=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        user=UserResponse.model_validate(user),
    )


def register_user(db: Session, user_in: UserCreate) -> User:
    normalized_email = user_in.email.strip().lower()

    existing_user = db.query(User).filter(User.email == normalized_email).first()
    if existing_user:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="A user with this email already exists.",
        )

    user = User(
        email=normalized_email,
        password_hash=security.hash_password(user_in.password),
        first_name=user_in.first_name,
        last_name=user_in.last_name,
    )
    db.add(user)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="A user with this email already exists.",
        )
    return user


def authenticate_user(db: Session, email: str, password: str) -> User:
    normalized_email = email.strip().lower()
    user = db.query(User).filter(User.email == normalized_email).first()

    password_hash = user.password_hash if user else _dummy_password_hash()
    if not security.verify_password(password, password_hash) or not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return user


def create_user_session(db: Session, user: User) -> TokenResponse:
    return _issue_session_tokens(db=db, user=user)


def rotate_refresh_token(db: Session, raw_token: str) -> TokenResponse:
    token_hash = security.hash_refresh_token(raw_token)

    token_record = (
        db.query(RefreshToken)
        .filter(RefreshToken.token == token_hash)
        .with_for_update()
        .first()
    )

    if not token_record:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid refresh token.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    if token_record.is_revoked:
        db.query(RefreshToken).filter(
            RefreshToken.user_id == token_record.user_id
        ).update({"is_revoked": True})
        db.commit()

        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Security breach detected: Refresh token reuse. All active sessions have been revoked. Please log in again.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    now = datetime.now(timezone.utc)
    if token_record.expires_at < now:
        token_record.is_revoked = True
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Refresh token has expired. Please log in again.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    user = db.query(User).filter(User.id == token_record.user_id).first()
    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found.",
        )

    token_record.is_revoked = True
    return _issue_session_tokens(db=db, user=user, now=now)


def revoke_refresh_token(db: Session, raw_token: str) -> None:
    token_hash = security.hash_refresh_token(raw_token)
    token_record = (
        db.query(RefreshToken)
        .filter(RefreshToken.token == token_hash)
        .first()
    )
    if token_record:
        token_record.is_revoked = True
        db.commit()
