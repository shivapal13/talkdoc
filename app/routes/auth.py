from fastapi import APIRouter, Depends, status
from fastapi.security import OAuth2PasswordRequestForm
from sqlalchemy.orm import Session
from app.core.deps import get_current_user
from app.core.database import get_db
from app.models.user import User
from app.schemas.auth import (
    RefreshTokenRequest,
    TokenResponse,
    UserCreate,
    UserLogin,
    UserResponse,
)
from app.services import auth_service

router = APIRouter()


@router.post(
    "/signup",
    response_model=TokenResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Register a new user and create active session",
)
def signup(user_in: UserCreate, db: Session = Depends(get_db)):
    user = auth_service.register_user(db=db, user_in=user_in)
    return auth_service.create_user_session(db=db, user=user)


@router.post(
    "/login",
    response_model=TokenResponse,
)
def login(credentials: UserLogin, db: Session = Depends(get_db)):
    user = auth_service.authenticate_user(
        db=db, email=credentials.email, password=credentials.password
    )
    return auth_service.create_user_session(db=db, user=user)


@router.post(
    "/login/access-token",
    response_model=TokenResponse,
)
def login_access_token(
    form_data: OAuth2PasswordRequestForm = Depends(),
    db: Session = Depends(get_db),
):
    user = auth_service.authenticate_user(
        db=db, email=form_data.username, password=form_data.password
    )
    return auth_service.create_user_session(db=db, user=user)


@router.post(
    "/refresh",
    response_model=TokenResponse,
)
def refresh(payload: RefreshTokenRequest, db: Session = Depends(get_db)):
    return auth_service.rotate_refresh_token(
        db=db, raw_token=payload.refresh_token
    )


@router.post(
    "/logout",
    status_code=status.HTTP_200_OK,
)
def logout(payload: RefreshTokenRequest, db: Session = Depends(get_db)):
    auth_service.revoke_refresh_token(db=db, raw_token=payload.refresh_token)
    return {"message": "Successfully logged out."}


@router.get(
    "/me",
    response_model=UserResponse,
    summary="Get current authenticated user profile",
)
def get_me(current_user: User = Depends(get_current_user)):
    return current_user
