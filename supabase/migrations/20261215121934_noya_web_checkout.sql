-- A web order has no Telegram identity until the buyer returns. Only the
-- server can create one, and a verified Prodamus payment is required to claim it.
CREATE TABLE public.noya_web_orders (
 order_num text PRIMARY KEY CHECK (order_num ~ '^noya-[0-9a-f-]{36}$'),
 ticket_hash text NOT NULL UNIQUE CHECK (ticket_hash ~ '^[0-9a-f]{64}$'),
 provider_plan_id text NOT NULL CHECK (provider_plan_id ~ '^[0-9]{1,15}$'),
 price_rub integer NOT NULL CHECK (price_rub > 0),
 created_at timestamptz NOT NULL DEFAULT now(),
 profile_id text UNIQUE CHECK (profile_id ~ '^[0-9]{1,30}$'),
 student_id uuid REFERENCES public.students(id) ON DELETE SET NULL,
 claimed_at timestamptz
);
CREATE INDEX noya_web_orders_student ON public.noya_web_orders(student_id);
CREATE INDEX noya_web_orders_pending ON public.noya_web_orders(created_at) WHERE profile_id IS NULL;

CREATE TABLE public.noya_web_receipts (
 payment_id text PRIMARY KEY CHECK (payment_id ~ '^[0-9]{1,40}$'),
 order_num text NOT NULL REFERENCES public.noya_web_orders(order_num),
 amount numeric NOT NULL CHECK (amount > 0),
 paid_at timestamptz NOT NULL,
 next_at timestamptz
);
CREATE INDEX noya_web_receipts_order ON public.noya_web_receipts(order_num,paid_at);
ALTER TABLE public.noya_web_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.noya_web_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.noya_web_orders, public.noya_web_receipts FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.noya_web_orders TO service_role;
GRANT SELECT ON public.noya_web_receipts TO service_role;

-- Refuse to overwrite any concurrent edit of the live callback.
DO $check$
BEGIN
 IF (SELECT md5(regexp_replace(prosrc,'\s+','','g')) FROM pg_proc
      WHERE oid='public.noya_club_record_confirmed_payment(text,text,text,numeric,timestamptz,timestamptz)'::regprocedure)
     IS DISTINCT FROM '1127cae035abfe500d063833aa560a0d' THEN
  RAISE EXCEPTION 'Review current callback before applying web checkout';
 END IF;
END;
$check$;

-- Existing 30-day procedure, unchanged except for the branch with no known
-- participant. Retain its signature, owner, permissions and subscription lock.
CREATE OR REPLACE FUNCTION public.noya_club_record_confirmed_payment(p_order_num text, p_provider_subscription_id text, p_payment_id text, p_amount numeric, p_paid_at timestamp with time zone, p_next_payment_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS TABLE(applied boolean, member_id uuid, paid_payments integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
 v_student uuid;
 v_existing uuid;
 v_previous_end timestamptz;
 v_period_end timestamptz;
 v_subscription uuid;
 v_created_payment uuid;
 v_referrer uuid;
 v_renewal boolean;
 v_wallet_owner uuid;
 v_renewal_coins integer;
 v_referral_coins integer := 0;
 v_now timestamptz := now();
BEGIN
 IF p_order_num LIKE 'noya-demo-%' THEN
  RAISE EXCEPTION 'demo payment cannot activate membership';
 END IF;
 IF p_payment_id IS NULL OR length(trim(p_payment_id))<1 OR length(p_payment_id)>100
  OR p_provider_subscription_id IS NULL OR length(p_provider_subscription_id)>100
  OR length(p_provider_subscription_id)<1
  OR p_amount IS NULL OR p_amount<=0 OR p_amount>1000000
  OR p_paid_at IS NULL OR p_paid_at > v_now + interval '2 days'
  OR p_paid_at < v_now - interval '2 years' THEN
  RAISE EXCEPTION 'invalid confirmed club payment';
 END IF;

 PERFORM pg_advisory_xact_lock(hashtextextended(p_provider_subscription_id, 19));
 SELECT ci.student_id INTO v_student
 FROM public.noya_club_checkout_intents ci
 WHERE ci.order_num = p_order_num
   AND ci.is_demo = false
   AND ci.status IN ('pending','paid')
   AND ci.created_at < p_paid_at + interval '2 days'
 ORDER BY ci.created_at DESC LIMIT 1 FOR UPDATE;
 IF v_student IS NULL THEN
   SELECT cs.student_id INTO v_student
   FROM public.club_subscriptions cs
   WHERE cs.prodamus_subscription_id = p_provider_subscription_id
   ORDER BY cs.created_at DESC LIMIT 1 FOR UPDATE;
 END IF;
 IF v_student IS NULL THEN
   -- Only the trusted subscription callback can reach this block. Hold
   -- pre-activation payments (including renewals without an order number).
   -- The same profile lock is held when a Telegram account claims the order.
   IF p_provider_subscription_id ~ '^[0-9]{1,30}$' AND p_payment_id ~ '^[0-9]{1,40}$' THEN
     DECLARE
       web public.noya_web_orders%ROWTYPE;
     BEGIN
       SELECT o.* INTO web FROM public.noya_web_orders o
       WHERE o.claimed_at IS NULL
         AND (o.order_num=p_order_num OR o.profile_id=p_provider_subscription_id)
       ORDER BY (o.order_num=p_order_num) DESC NULLS LAST LIMIT 1 FOR UPDATE;
       IF FOUND THEN
         IF web.profile_id IS NOT NULL AND web.profile_id<>p_provider_subscription_id THEN
           RAISE EXCEPTION 'Web subscription mismatch';
         END IF;
         IF web.profile_id IS NULL AND (web.price_rub<>p_amount OR web.created_at>p_paid_at+interval '2 days') THEN
           RAISE EXCEPTION 'Unexpected web payment';
         END IF;
         IF EXISTS (SELECT FROM public.payments WHERE prodamus_payment_id=p_payment_id) THEN
           RAISE EXCEPTION 'Payment already assigned';
         END IF;
         INSERT INTO public.noya_web_receipts(payment_id,order_num,amount,paid_at,next_at)
          VALUES (p_payment_id,web.order_num,p_amount,p_paid_at,p_next_payment_at)
          ON CONFLICT (payment_id) DO NOTHING;
         IF NOT EXISTS (SELECT FROM public.noya_web_receipts r WHERE r.payment_id=p_payment_id
              AND r.order_num=web.order_num AND r.amount=p_amount) THEN
           RAISE EXCEPTION 'Web receipt mismatch';
         END IF;
         IF web.profile_id IS NULL THEN
           UPDATE public.noya_web_orders SET profile_id=p_provider_subscription_id WHERE order_num=web.order_num;
         END IF;
       END IF;
     END;
   END IF;
   RETURN QUERY SELECT false, NULL::uuid, 0::integer;
   RETURN;
 END IF;

 SELECT p.id INTO v_existing FROM public.payments p WHERE p.prodamus_payment_id=p_payment_id LIMIT 1;
 IF v_existing IS NOT NULL THEN
   RETURN QUERY SELECT false,v_student,
     (SELECT count(*)::integer FROM public.payments p WHERE p.student_id=v_student AND p.product_type='club' AND p.status='paid');
   RETURN;
 END IF;

 SELECT cs.id, cs.end_date INTO v_subscription,v_previous_end
 FROM public.club_subscriptions cs
 WHERE cs.prodamus_subscription_id=p_provider_subscription_id
 ORDER BY cs.created_at DESC LIMIT 1 FOR UPDATE;
 IF v_subscription IS NOT NULL AND
   NOT EXISTS (SELECT 1 FROM public.club_subscriptions cs WHERE cs.id=v_subscription AND cs.student_id=v_student) THEN
   RAISE EXCEPTION 'subscription owner mismatch';
 END IF;

 -- A trial or manually granted subscription has no earlier verified paid period.
 SELECT v_subscription IS NOT NULL
   AND p_paid_at >= '2026-11-14 09:28:40.067076+00'::timestamptz
   AND p_payment_id ~ '^[0-9]{1,40}$'
   AND EXISTS (
     SELECT 1
     FROM public.payments p
     WHERE p.student_id=v_student AND p.product_type='club'
       AND p.product_id='noya:' || p_provider_subscription_id
       AND p.status='paid' AND p.currency='RUB' AND p.amount>0 AND p.paid_at<p_paid_at
       AND p.prodamus_payment_id ~ '^[0-9]{1,40}$'
   )
 INTO v_renewal;

 INSERT INTO public.payments(student_id,product_type,product_id,prodamus_payment_id,amount,currency,status,paid_at)
 VALUES (v_student,'club','noya:' || p_provider_subscription_id,p_payment_id,p_amount,'RUB','paid',p_paid_at)
 ON CONFLICT (prodamus_payment_id) DO NOTHING RETURNING id INTO v_created_payment;
 IF v_created_payment IS NULL THEN
   RETURN QUERY SELECT false,v_student,
    (SELECT count(*)::integer FROM public.payments p WHERE p.student_id=v_student AND p.product_type='club' AND p.status='paid');
   RETURN;
 END IF;

 -- NOYA CLUB subscription uses exactly 30-day paid periods.
 v_period_end := p_paid_at + interval '30 days';
 IF v_subscription IS NULL THEN
   INSERT INTO public.club_subscriptions
    (student_id,status,price,currency,start_date,end_date,next_payment_date,prodamus_subscription_id)
   VALUES(v_student,'active',p_amount,'RUB',p_paid_at,v_period_end,v_period_end,p_provider_subscription_id);
 ELSE
   -- A verified renewal extends from the previous paid expiry, even if charged early.
   v_period_end := greatest(coalesce(v_previous_end,p_paid_at),p_paid_at) + interval '30 days';
   UPDATE public.club_subscriptions
   SET status='active',end_date=v_period_end,next_payment_date=v_period_end,
       price=p_amount,currency='RUB'
   WHERE id=v_subscription;
 END IF;
 UPDATE public.noya_club_checkout_intents SET status='paid',paid_at=p_paid_at
 WHERE order_num=p_order_num AND student_id=v_student;

 -- Each independently confirmed 2,900 RUB subscription charge (initial and
 -- every renewal) earns the original referrer 500 NOINCOINS.
 -- The existing unique payment guard above rejects duplicate Prodamus callbacks.
 IF p_amount >= 2900 THEN
   SELECT a.inviter_student_id INTO v_referrer
   FROM public.noya_referral_attributions a
   WHERE a.referred_student_id=v_student
     AND a.created_at<=p_paid_at + interval '5 minutes'
   FOR UPDATE;
 END IF;

 -- Coin redemption and referral credits use the same wallet lock.
 -- Lock both wallets in the same order when members have invited each other.
 FOR v_wallet_owner IN
   SELECT owner_id
   FROM (VALUES (CASE WHEN v_renewal THEN v_student END), (v_referrer)) AS owners(owner_id)
   WHERE owner_id IS NOT NULL GROUP BY owner_id ORDER BY owner_id
 LOOP
   PERFORM pg_advisory_xact_lock(hashtextextended(v_wallet_owner::text,7338));
 END LOOP;

 IF v_renewal THEN
   INSERT INTO public.noya_coin_wallets(student_id)
   VALUES(v_student) ON CONFLICT(student_id) DO NOTHING;

   INSERT INTO public.noya_coin_ledger(student_id,coins,reason,source_key)
   VALUES(v_student,500,'Продление подписки NOYA CLUB','renewal:'||p_payment_id)
   ON CONFLICT(student_id,source_key) DO NOTHING RETURNING coins INTO v_renewal_coins;

   IF v_renewal_coins IS NOT NULL THEN
     UPDATE public.noya_coin_wallets w
     SET balance=w.balance+v_renewal_coins,
         lifetime_earned=w.lifetime_earned+v_renewal_coins,updated_at=now()
     WHERE w.student_id=v_student;
   END IF;
 END IF;

 IF v_referrer IS NOT NULL AND v_referrer<>v_student THEN
   INSERT INTO public.noya_coin_wallets(student_id)
   VALUES(v_referrer) ON CONFLICT(student_id) DO NOTHING;
   -- Each VERIFIED payment gets a unique ledger key. Resent notifications
   -- or replayed renewals cannot issue the same reward twice.
   INSERT INTO public.noya_coin_ledger(student_id,coins,reason,source_key)
   VALUES(v_referrer,500,'Оплата подписки приглашённым другом NOYA CLUB',
     'referral:'||v_student::text||':'||p_payment_id)
   ON CONFLICT(student_id,source_key) DO NOTHING
   RETURNING coins INTO v_referral_coins;
   IF coalesce(v_referral_coins,0)=500 THEN
     UPDATE public.noya_coin_wallets w
     SET balance=w.balance+500,lifetime_earned=w.lifetime_earned+500,
         updated_at=now()
     WHERE w.student_id=v_referrer;
   END IF;
   UPDATE public.noya_referral_attributions a
   SET credited_at=coalesce(a.credited_at,p_paid_at)
   WHERE a.referred_student_id=v_student;
 END IF;
 RETURN QUERY SELECT true,v_student,
   (SELECT count(*)::integer FROM public.payments p WHERE p.student_id=v_student AND p.product_type='club' AND p.status='paid');
END;
$function$;

REVOKE ALL ON FUNCTION public.noya_club_record_confirmed_payment(text,text,text,numeric,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.noya_club_record_confirmed_payment(text,text,text,numeric,timestamptz,timestamptz) TO service_role;

-- A transfer to the usual membership ledger is atomic. The signed Telegram
-- identity is supplied by the backend only, never from client account fields.
CREATE FUNCTION public.noya_web_claim(p_hash text, p_telegram_id bigint, p_first text, p_last text, p_username text)
RETURNS TABLE(result text) LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $claim$
DECLARE
 web public.noya_web_orders%ROWTYPE;
 r public.noya_web_receipts%ROWTYPE;
 owner_id uuid;
 profile text;
 item record;
BEGIN
 IF p_telegram_id IS NULL OR p_telegram_id<=0 OR p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' THEN
  RETURN QUERY SELECT 'invalid'::text; RETURN;
 END IF;
 SELECT o.profile_id INTO profile FROM public.noya_web_orders o WHERE o.ticket_hash=p_hash;
 IF NOT FOUND THEN RETURN QUERY SELECT 'invalid'::text; RETURN; END IF;
 IF profile IS NULL THEN RETURN QUERY SELECT 'pending'::text; RETURN; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(profile,19));
 SELECT o.* INTO STRICT web FROM public.noya_web_orders o WHERE o.ticket_hash=p_hash FOR UPDATE;
 SELECT s.id INTO owner_id FROM public.students s WHERE s.telegram_id=p_telegram_id;
 IF web.claimed_at IS NOT NULL THEN
  RETURN QUERY SELECT CASE WHEN web.student_id=owner_id THEN 'active' ELSE 'used' END; RETURN;
 END IF;
 IF web.profile_id IS DISTINCT FROM profile OR NOT EXISTS (SELECT FROM public.noya_web_receipts x
     WHERE x.order_num=web.order_num AND x.paid_at>now()-interval '30 days') THEN
  RETURN QUERY SELECT 'expired'::text; RETURN;
 END IF;
 IF owner_id IS NULL THEN
  INSERT INTO public.students(telegram_id,first_name,last_name,username)
   VALUES(p_telegram_id,left(p_first,128),left(p_last,128),nullif(left(p_username,64),''))
   ON CONFLICT (telegram_id) DO NOTHING;
  SELECT s.id INTO STRICT owner_id FROM public.students s WHERE s.telegram_id=p_telegram_id;
 END IF;
 INSERT INTO public.noya_club_checkout_intents(student_id,order_num,provider_plan_id,created_at,is_demo)
  VALUES(owner_id,web.order_num,web.provider_plan_id,web.created_at,false);
 FOR r IN SELECT x.* FROM public.noya_web_receipts x WHERE x.order_num=web.order_num ORDER BY x.paid_at,x.payment_id LOOP
   SELECT * INTO STRICT item FROM public.noya_club_record_confirmed_payment(
     web.order_num,profile,r.payment_id,r.amount,r.paid_at,r.next_at);
   IF item.applied IS NOT TRUE OR item.member_id IS DISTINCT FROM owner_id THEN
    RAISE EXCEPTION 'Cannot apply confirmed web receipt';
   END IF;
 END LOOP;
 UPDATE public.noya_web_orders SET student_id=owner_id, claimed_at=now() WHERE ticket_hash=p_hash;
 RETURN QUERY SELECT 'active'::text;
END;
$claim$;
REVOKE ALL ON FUNCTION public.noya_web_claim(text,bigint,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.noya_web_claim(text,bigint,text,text,text) TO service_role;
