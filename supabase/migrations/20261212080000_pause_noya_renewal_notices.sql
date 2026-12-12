-- Pause all pre-renewal reminders, including already running bot instances.
CREATE OR REPLACE VIEW public.noya_renewal_schedule WITH (security_invoker=true) AS
SELECT s.id AS subscription_id,s.student_id,u.telegram_id,s.price,s.next_payment_date AS due_at,
 (s.next_payment_date AT TIME ZONE 'Europe/Moscow')::date - 2 AS notice_day
FROM public.noya_verified_club_subscriptions s
JOIN public.students u ON u.id=s.student_id
WHERE false;
