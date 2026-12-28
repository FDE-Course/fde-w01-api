-- 0002_prompt_version — "which prompt produced this answer?" must be answerable later.
alter table llm_calls add column prompt_name text;
alter table llm_calls add column prompt_version text;
-- PROMPT caching at the provider (discounted input tokens), NOT our Redis response cache.
-- null = the provider did not report it.
alter table llm_calls add column cached_input_tokens int;
alter table llm_calls add column served_by text;   -- 'primary' | 'fallback'
