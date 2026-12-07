-- 07.12.2026 (власник: «обновления чтоб прилетали на все ПК через сервер Supabase»).
-- Відкрите сховище версій програми: шматки файлів (releases/<випуск>/<sha256>.bin) і підписаний перелік latest.json.
-- Читати може будь-хто (як і веб-версію програми), але програма ставить лише перелік, підписаний ключем власника,
-- і звіряє кожен шматок за SHA-256 (apps/desktop/src/updates/cloudRelease.ts). Писати може лише службовий ключ
-- (apps/desktop/scripts/publish-release.cjs на головному ПК) — політик для запису немає.
-- Розмір одного обʼєкта — до 16 МБ (шматки по 2 МБ).
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('forsage-releases', 'forsage-releases', true, 16777216, ARRAY['application/octet-stream', 'application/json'])
ON CONFLICT (id) DO NOTHING;
