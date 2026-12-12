CREATE TABLE public.noya_billing_sync (
 subscription_id uuid PRIMARY KEY REFERENCES public.club_subscriptions(id) ON DELETE CASCADE,
 target_at timestamptz NOT NULL,
 synced_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.noya_billing_sync ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.noya_billing_sync FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.noya_billing_sync TO service_role;

CREATE VIEW public.noya_billing_pending WITH (security_invoker=true) AS
SELECT s.id AS subscription_id,s.prodamus_subscription_id AS profile,
 s.next_payment_date AS target_at, receipt.paid_at, plan.provider_plan_id AS plan
FROM public.club_subscriptions s
JOIN LATERAL (
 SELECT p.paid_at FROM public.payments p
 WHERE p.student_id=s.student_id AND p.product_type='club'
 AND p.product_id='noya:'||s.prodamus_subscription_id AND p.status='paid'
 AND p.amount>0 AND p.currency='RUB' AND p.prodamus_payment_id ~ '^[0-9]{1,40}$'
 ORDER BY p.paid_at DESC LIMIT 1
) receipt ON true
JOIN LATERAL (
 SELECT c.provider_plan_id FROM public.noya_club_checkout_intents c
 WHERE c.student_id=s.student_id AND c.status='paid' AND NOT c.is_demo
 AND c.paid_at BETWEEN s.start_date AND receipt.paid_at
 ORDER BY c.paid_at ASC LIMIT 1
) plan ON true
LEFT JOIN public.noya_billing_sync b ON b.subscription_id=s.id
WHERE s.status='active' AND s.autorenew_cancelled_at IS NULL
 AND s.next_payment_date=s.end_date AND s.end_date>now()+interval '1 hour'
 AND s.start_date >= '2026-12-12 00:00:00+03'
 AND s.prodamus_subscription_id ~ '^[0-9]{1,30}$'
 AND s.prodamus_subscription_id<>plan.provider_plan_id
 AND s.end_date BETWEEN receipt.paid_at+interval '28 days' AND receipt.paid_at+interval '35 days'
 AND b.target_at IS DISTINCT FROM s.next_payment_date;
REVOKE ALL ON public.noya_billing_pending FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.noya_billing_pending TO service_role;
