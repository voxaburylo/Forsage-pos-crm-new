-- 29.11.2026, слово власника: «через помічника не можемо взяти 1000 товарів і зробити до них опис і характеристики».
-- Фонова задача помічника тепер уміє ще й «опис і характеристики» наших товарів.
-- Лише розширення наявних правил і нові порожні поля. Наявні дані не змінюються.

ALTER TABLE public.ai_jobs DROP CONSTRAINT IF EXISTS ai_jobs_task_check;
ALTER TABLE public.ai_jobs ADD CONSTRAINT ai_jobs_task_check
  CHECK (task IN ('cleanup', 'translate', 'cleanup_translate', 'describe'));

ALTER TABLE public.ai_jobs DROP CONSTRAINT IF EXISTS ai_jobs_filter_check;
ALTER TABLE public.ai_jobs ADD CONSTRAINT ai_jobs_filter_check
  CHECK (filter IN ('messy_names', 'russian_names', 'all', 'in_stock'));

-- Необовʼязкова категорія: «опис для всіх акумуляторів».
ALTER TABLE public.ai_jobs ADD COLUMN IF NOT EXISTS category_id uuid;

-- Що помічник пропонує записати в картку: {"notes": "…", "specs": {"capacity": "60", …}}.
ALTER TABLE public.ai_job_items ADD COLUMN IF NOT EXISTS new_fields jsonb
  CHECK (new_fields IS NULL OR pg_column_size(new_fields) <= 16000);
