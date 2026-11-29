from fastapi import APIRouter

from .Users import router as users_router
from .Admin import admin_router
from .LlmChatEp import llmRouter
from .MFA import mfa_router
from .EmailOTP import email_otp_router
from .Projects import projects_router
from .Conversations import conversations_router
from .Messages import messages_router
from .MessageToolCalls import tool_calls_router
from .MessageCitations import citations_router
from .UsageLedger import usage_router

v1_router = APIRouter()
v1_router.include_router(users_router)
v1_router.include_router(admin_router)
v1_router.include_router(llmRouter)
v1_router.include_router(mfa_router)
v1_router.include_router(email_otp_router)
v1_router.include_router(projects_router)
v1_router.include_router(conversations_router)
v1_router.include_router(messages_router)
v1_router.include_router(tool_calls_router)
v1_router.include_router(citations_router)
v1_router.include_router(usage_router)
