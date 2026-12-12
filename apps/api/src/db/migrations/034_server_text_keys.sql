-- 034: structured text keys for server-built decision-inbox summaries (v0.6 L-2, additive).
--   `summary` keeps the Turkish sentence (compatibility, e2e, push text); `title_key` + `title_params` let the web render the same
--   card in the UI language. NULL = free text (model-generated or untemplated) → the web shows `summary` as is.
ALTER TABLE decisions ADD COLUMN IF NOT EXISTS title_key text;
ALTER TABLE decisions ADD COLUMN IF NOT EXISTS title_params jsonb;
