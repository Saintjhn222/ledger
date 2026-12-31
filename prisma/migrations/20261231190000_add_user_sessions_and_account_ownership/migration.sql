BEGIN;

CREATE TABLE public.users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT NOT NULL UNIQUE,
    "passwordHash" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE public.sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    "userId" UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    "tokenHash" TEXT NOT NULL UNIQUE,
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,
    "revokedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "sessions_userId_idx" ON public.sessions ("userId");

CREATE TABLE public.account_owners (
    "accountId" UUID PRIMARY KEY REFERENCES public.accounts(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    "userId" UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE INDEX "account_owners_userId_idx" ON public.account_owners ("userId");

COMMIT;
