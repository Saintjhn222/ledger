BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TYPE public."ScheduleCadence" AS ENUM ('ONCE', 'DAILY');
CREATE TYPE public."ScheduleStatus" AS ENUM ('ACTIVE', 'PAUSED', 'CANCELLED', 'COMPLETED');
CREATE TYPE public."OccurrenceStatus" AS ENUM ('PENDING', 'RETRY', 'SUCCEEDED', 'FAILED');

CREATE TABLE public.schedules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    "ownerId" UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    "senderId" UUID NOT NULL REFERENCES public.account_owners("accountId") ON DELETE RESTRICT ON UPDATE RESTRICT,
    "receiverId" UUID NOT NULL REFERENCES public.account_owners("accountId") ON DELETE RESTRICT ON UPDATE RESTRICT,
    amount BIGINT NOT NULL CHECK (amount > 0),
    cadence public."ScheduleCadence" NOT NULL,
    "startAt" TIMESTAMPTZ(6) NOT NULL,
    "endAt" TIMESTAMPTZ(6),
    "nextDueAt" TIMESTAMPTZ(6),
    status public."ScheduleStatus" NOT NULL DEFAULT 'ACTIVE',
    CONSTRAINT schedules_distinct_accounts CHECK ("senderId" <> "receiverId"),
    CONSTRAINT schedules_end CHECK (
        (cadence = 'ONCE' AND "endAt" IS NULL) OR
        (cadence = 'DAILY' AND "endAt" IS NOT NULL AND "endAt" >= "startAt")
    ),
    CONSTRAINT schedules_due CHECK (
        ("nextDueAt" IS NULL) = (status IN ('COMPLETED', 'CANCELLED'))
        AND ("nextDueAt" IS NULL OR "nextDueAt" BETWEEN "startAt" AND COALESCE("endAt", "startAt"))
    )
);
CREATE INDEX "schedules_ownerId_idx" ON public.schedules ("ownerId");
CREATE INDEX "schedules_nextDueAt_idx" ON public.schedules ("nextDueAt");

CREATE TABLE public.occurrences (
    id UUID PRIMARY KEY,
    "scheduleId" UUID NOT NULL REFERENCES public.schedules(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    "dueAt" TIMESTAMPTZ(6) NOT NULL,
    status public."OccurrenceStatus" NOT NULL DEFAULT 'PENDING',
    "attemptCount" INTEGER NOT NULL DEFAULT 0 CHECK ("attemptCount" BETWEEN 0 AND 4),
    "nextAttemptAt" TIMESTAMPTZ(6),
    "idempotencyKey" TEXT NOT NULL UNIQUE CHECK ("idempotencyKey" = 'scheduler:' || id::text),
    "transactionId" UUID UNIQUE REFERENCES public.ledger_transactions(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    UNIQUE ("scheduleId", "dueAt"),
    CONSTRAINT occurrences_receipt CHECK ((status = 'SUCCEEDED') = ("transactionId" IS NOT NULL)),
    CONSTRAINT occurrences_retry CHECK (status <> 'RETRY' OR ("nextAttemptAt" IS NOT NULL AND "attemptCount" BETWEEN 1 AND 3))
);
CREATE INDEX "occurrences_nextAttemptAt_idx" ON public.occurrences ("nextAttemptAt");

CREATE TABLE public.attempts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    "occurrenceId" UUID NOT NULL REFERENCES public.occurrences(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    "attemptNo" INTEGER NOT NULL CHECK ("attemptNo" BETWEEN 1 AND 4),
    outcome public."OccurrenceStatus" NOT NULL CHECK (outcome <> 'PENDING'),
    "errorCode" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE ("occurrenceId", "attemptNo")
);
COMMIT;
