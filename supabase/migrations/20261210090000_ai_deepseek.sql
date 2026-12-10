-- 10.12.2026, власник: «додай ще DeepSeek V4 Pro, я додам API-ключ, хочу спробувати, як він працює як ШІ-помічник».
-- Другий постачальник ШІ для чату помічника. Ключ DeepSeek зберігається окремо від ключа Anthropic, так само
-- зашифрованим (AES-256-GCM), і клієнту не віддається (adminService, syncRolePolicy, копія сервера його прибирають).
-- ai_chat_provider — хто відповідає в чаті: 'claude' (як і було) або 'deepseek'. Фото, накладні з фото, VIN з фото,
-- фонові задачі й тексти сайту завжди йдуть до Claude: DeepSeek V4 Pro фото не бачить.
ALTER TABLE public.shop_settings ADD COLUMN IF NOT EXISTS ai_deepseek_api_key_encrypted TEXT;
ALTER TABLE public.shop_settings ADD COLUMN IF NOT EXISTS ai_chat_provider VARCHAR(20) NOT NULL DEFAULT 'claude';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shop_settings_ai_chat_provider_check') THEN
    ALTER TABLE public.shop_settings
      ADD CONSTRAINT shop_settings_ai_chat_provider_check CHECK (ai_chat_provider IN ('claude', 'deepseek'));
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
