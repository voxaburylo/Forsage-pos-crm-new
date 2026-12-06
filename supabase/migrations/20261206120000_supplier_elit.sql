-- Постачальник Еліт (слово власника 06.12.2026: «у мене є логін і пароль, підключай ціни й залишки, викачуй, щоб уся база була в нас»).
-- Входить логіном і паролем каталогу eCAT, як GPL і Автотехнікс: сервер зберігає їх у тому самому полі, що й ключ Омеги, — лише в хмарі.
-- Змінюється тільки перелік дозволених постачальників; таблиці товарів, складів і лічильник запитів — ті самі.
ALTER TABLE public.supplier_api_connections DROP CONSTRAINT IF EXISTS supplier_api_connections_provider_check;
ALTER TABLE public.supplier_api_connections ADD CONSTRAINT supplier_api_connections_provider_check CHECK (provider IN ('omega', 'gpl', 'autotechnics', 'elit'));
