CREATE TABLE public.noya_renewal_notices (
 subscription_id uuid NOT NULL REFERENCES public.club_subscriptions(id),
 due_at timestamptz NOT NULL,
 kind text NOT NULL CHECK(kind IN ('charge','progress')),
 claimed_at timestamptz NOT NULL DEFAULT now(),
 state text NOT NULL DEFAULT 'claimed' CHECK(state IN ('claimed','sent','failed','skipped')),
 sent_at timestamptz,
 PRIMARY KEY(subscription_id,due_at,kind)
);
ALTER TABLE public.noya_renewal_notices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.noya_renewal_notices FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.noya_renewal_notices TO service_role;

CREATE TABLE public.noya_renewal_events (
 subscription_id uuid NOT NULL REFERENCES public.club_subscriptions(id),
 occurred_at timestamptz NOT NULL,
 inactive boolean NOT NULL,
 PRIMARY KEY(subscription_id,occurred_at,inactive)
);
ALTER TABLE public.noya_renewal_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.noya_renewal_events FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT ON public.noya_renewal_events TO service_role;
CREATE FUNCTION public.noya_notice_event(p_profile text,p_order text,p_at timestamptz,p_inactive boolean)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,public AS $event$
 INSERT INTO public.noya_renewal_events(subscription_id,occurred_at,inactive)
 SELECT s.id,p_at,p_inactive FROM public.noya_verified_club_subscriptions s
 WHERE s.price>0 AND s.status='active' AND s.end_date>now()
 AND p_at BETWEEN s.start_date-interval '5 minutes' AND now()+interval '1 day'
 AND ((p_profile<>'' AND s.prodamus_subscription_id=p_profile)
 OR (p_profile='' AND p_order<>'' AND EXISTS(
 SELECT FROM public.noya_club_checkout_intents ci WHERE ci.order_num=p_order
 AND ci.student_id=s.student_id AND ci.status='paid' AND NOT ci.is_demo
 AND ci.paid_at BETWEEN s.start_date AND s.end_date)))
 ON CONFLICT DO NOTHING;
$event$;
REVOKE ALL ON FUNCTION public.noya_notice_event(text,text,timestamptz,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.noya_notice_event(text,text,timestamptz,boolean) TO service_role;

CREATE VIEW public.noya_renewal_schedule WITH (security_invoker=true) AS
SELECT s.id AS subscription_id,s.student_id,u.telegram_id,s.price,s.next_payment_date AS due_at,
 (s.next_payment_date AT TIME ZONE 'Europe/Moscow')::date - 2 AS notice_day
FROM public.noya_verified_club_subscriptions s
JOIN public.students u ON u.id=s.student_id
WHERE s.status='active' AND s.price>0 AND s.currency='RUB' AND s.gift_campaign_id IS NULL
 AND s.start_date<=now() AND s.end_date>now() AND s.next_payment_date>now()
 AND s.autorenew_cancelled_at IS NULL AND s.prodamus_subscription_id ~ '^[0-9]+$'
 AND NOT coalesce((SELECT e.inactive FROM public.noya_renewal_events e
 WHERE e.subscription_id=s.id ORDER BY e.occurred_at DESC,e.inactive DESC LIMIT 1),false)
 AND u.telegram_id>0 AND NOT EXISTS (
 SELECT FROM public.noya_club_cancellations c WHERE c.subscription_id=s.id AND c.state IN ('pending','confirmed')
 );
REVOKE ALL ON public.noya_renewal_schedule FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.noya_renewal_schedule TO service_role;
