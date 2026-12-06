-- =============================================================================
-- 0044 · Version 87 · Home page details
--   * Opening hours: every day 8:30 AM – 10:00 PM (the Open / Closed badge follows these hours)
--   * Family store: Lukmania Aryavaidyasala (was "Pallikkal Ayurvedic Store")
--   * Instagram: https://www.instagram.com/pallikkalpharmacy/
--   * Map search names for the small maps (the "Open in Google Maps" buttons use the exact map links)
-- Changes the saved website settings and the defaults. Everything can still be changed later in
-- Settings → Website. Run after 0035. Safe to run more than once.
-- =============================================================================

CREATE OR REPLACE FUNCTION public._site_defaults()
RETURNS jsonb LANGUAGE sql IMMUTABLE
AS $$ SELECT jsonb_build_object(
  'published', true,
  'headline', 'Your Health. Our Priority.',
  'hero_text', 'Trusted pharmacy care, genuine medicines and everyday health essentials for you and your family.',
  'about_text', 'Pallikkal Pharmacy is a trusted local pharmacy at Pallikkal Bazar, Malappuram, dedicated to providing genuine medicines, reliable advice and everyday health essentials for you and your family.',
  'whatsapp', '',
  'hours', (SELECT jsonb_agg(jsonb_build_object('day', d, 'open', '08:30', 'close', '22:00', 'closed', false) ORDER BY d) FROM generate_series(0, 6) d),
  'delivery', jsonb_build_object('enabled', true, 'radius_km', 5, 'min_order', 300, 'note', 'Please call or WhatsApp to confirm delivery to your address.'),
  'offers', '[]'::jsonb,
  'ayurveda', jsonb_build_object('enabled', true, 'name', 'Lukmania Aryavaidyasala', 'text', 'Traditional Ayurvedic products and wellness essentials for a natural and healthier lifestyle.',
                                 'address', 'Pallikkal Bazar, Malappuram', 'phone', '', 'email', '', 'website', '',
                                 'map_query', 'Lukmania Aryavaidyasala, Pallikkal Bazar, Malappuram'),
  'map_query', 'Pallikkal Pharmacy, Pallikkal Bazar, Malappuram 673634',
  'socials', jsonb_build_object('facebook', '', 'instagram', 'https://www.instagram.com/pallikkalpharmacy/', 'youtube', ''),
  'images', jsonb_build_object('hero', '', 'about', '', 'ayurveda', '', 'store_main', '', 'store_ayur', ''),
  'stock_check', true,
  'show_drug_licence', true
) $$;

DO $$
DECLARE v_hours jsonb := (SELECT jsonb_agg(jsonb_build_object('day', d, 'open', '08:30', 'close', '22:00', 'closed', false) ORDER BY d) FROM generate_series(0, 6) d);
BEGIN
  IF to_regclass('public.pharmacy_settings') IS NULL THEN RETURN; END IF;
  UPDATE public.pharmacy_settings SET
    value = value
      || jsonb_build_object('hours', v_hours)
      || jsonb_build_object('map_query', CASE WHEN COALESCE(value->>'map_query', '') = '' THEN 'Pallikkal Pharmacy, Pallikkal Bazar, Malappuram 673634' ELSE value->>'map_query' END)
      || jsonb_build_object('ayurveda', COALESCE(value->'ayurveda', '{}'::jsonb) || jsonb_build_object(
           'name', 'Lukmania Aryavaidyasala',
           'map_query', 'Lukmania Aryavaidyasala, Pallikkal Bazar, Malappuram',
           'address', CASE WHEN COALESCE(value->'ayurveda'->>'address', '') = '' THEN 'Pallikkal Bazar, Malappuram' ELSE value->'ayurveda'->>'address' END))
      || jsonb_build_object('socials', COALESCE(value->'socials', '{}'::jsonb) || jsonb_build_object('instagram',
           CASE WHEN COALESCE(value->'socials'->>'instagram', '') ~* '^https://' THEN value->'socials'->>'instagram' ELSE 'https://www.instagram.com/pallikkalpharmacy/' END)),
    updated_at = now()
  WHERE key = 'website';
END $$;

-- Check: every row should say true
SELECT 'home page hours every day 08:30 – 22:00' AS check_name,
  (SELECT bool_and((x->>'open') = '08:30' AND (x->>'close') = '22:00') FROM jsonb_array_elements(public._site_settings(public._site_branch())->'hours') x)::text AS result
UNION ALL
SELECT 'family store is Lukmania Aryavaidyasala', (public._site_settings(public._site_branch())->'ayurveda'->>'name' = 'Lukmania Aryavaidyasala')::text;
