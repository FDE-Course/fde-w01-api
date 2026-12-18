-- 0001_init — Day 3 data model. NEVER edit this file once applied:
-- the migrator stores its checksum and refuses to boot if it changes.
-- Change the schema by adding 0002_<something>.sql instead.

create table users (
  id            char(26) primary key,          -- ULID: sortable by time, safe in URLs
  username      text unique not null,
  password_hash text not null,
  scopes        text[] not null,
  created_at    timestamptz not null default now()
);

create table conversations (
  id         char(26) primary key,
  user_id    char(26) not null references users(id) on delete cascade,
  title      text,
  created_at timestamptz not null default now()
);
create index on conversations (user_id, created_at desc);

create table messages (
  id              char(26) primary key,
  conversation_id char(26) not null references conversations(id) on delete cascade,
  role            text not null check (role in ('system','user','assistant')),
  content         text not null,
  created_at      timestamptz not null default now()
);
create index on messages (conversation_id, id);

-- every LLM call, kept for cost tracking and later evals (Week 4)
create table llm_calls (
  id              char(26) primary key,
  user_id         char(26) references users(id),
  conversation_id char(26) references conversations(id),
  kind            text not null,          -- chat | stream | extract
  provider        text not null,
  model           text not null,
  request         jsonb not null,          -- messages + params sent
  response        jsonb,                   -- content or parsed object
  status          text not null,           -- ok | error | aborted
  error           text,
  input_tokens    int,
  output_tokens   int,
  cost_usd        numeric(12,6),
  latency_ms      int,
  attempts        int not null default 1,
  created_at      timestamptz not null default now()
);
create index on llm_calls (user_id, created_at desc);
