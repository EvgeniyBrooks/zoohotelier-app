BEGIN;
SET LOCAL ROLE service_role;
DO $test$
DECLARE
  web text := 'noya-' || gen_random_uuid();
  t text := md5(gen_random_uuid()::text) || md5(gen_random_uuid()::text);
  profile text := '812'||floor(random()*1e15)::bigint;
  pay text := '347'||floor(random()*1e15)::bigint;
  tg bigint := 600000000000000+floor(random()*1e12)::bigint;
  member uuid;
  result text;
  wrong boolean := false;
  at_time timestamptz := now()-interval '1 hour';
BEGIN
  IF has_table_privilege('anon','public.noya_web_orders','select') OR
     has_table_privilege('authenticated','public.noya_web_receipts','select') OR
     has_function_privilege('anon','public.noya_web_claim(text,bigint,text,text,text)','execute') OR
     has_function_privilege('authenticated','public.noya_web_claim(text,bigint,text,text,text)','execute') THEN RAISE EXCEPTION 'privileges'; END IF;
  INSERT INTO public.noya_web_orders(order_num,ticket_hash,provider_plan_id,price_rub)
  VALUES(web,t,'101',2900);
  SELECT c.result INTO result FROM public.noya_web_claim(t,tg,'Test','','') c;
  IF result<>'pending' OR EXISTS(SELECT FROM public.students WHERE telegram_id=tg) THEN RAISE EXCEPTION 'unpaid activation'; END IF;
  BEGIN
    PERFORM * FROM public.noya_club_record_confirmed_payment(web,profile,pay,20,at_time);
  EXCEPTION WHEN raise_exception THEN wrong := true; END;
  IF NOT wrong THEN RAISE EXCEPTION 'bad price'; END IF;
  PERFORM * FROM public.noya_club_record_confirmed_payment(web,profile,pay,2900,at_time);
  PERFORM * FROM public.noya_club_record_confirmed_payment(web,profile,pay,2900,at_time);
  IF (SELECT count(*) FROM public.noya_web_receipts WHERE order_num=web)<>1 OR
     EXISTS(SELECT FROM public.payments WHERE prodamus_payment_id=pay) THEN RAISE EXCEPTION 'holding'; END IF;
  SELECT c.result INTO result FROM public.noya_web_claim(repeat('e',64),tg,'Test','','') c;
  IF result<>'invalid' THEN RAISE EXCEPTION 'wrong code'; END IF;
  SELECT c.result INTO result FROM public.noya_web_claim(t,tg,'Test','','') c;
  IF result<>'active' THEN RAISE EXCEPTION 'failed activation'; END IF;
  SELECT id INTO STRICT member FROM public.students WHERE telegram_id=tg;
  SELECT c.result INTO result FROM public.noya_web_claim(t,tg+1,'Test','','') c;
  IF result<>'used' OR EXISTS(SELECT FROM public.students WHERE telegram_id=tg+1) THEN RAISE EXCEPTION 'taken'; END IF;
  SELECT c.result INTO result FROM public.noya_web_claim(t,tg,'Test','','') c;
  IF result<>'active' THEN RAISE EXCEPTION 'repeat'; END IF;
  PERFORM * FROM public.noya_club_record_confirmed_payment(web,profile,pay,2900,at_time);
  IF NOT EXISTS(SELECT FROM public.club_subscriptions WHERE prodamus_subscription_id=profile AND student_id=member AND status='active' AND end_date=at_time+interval '30 days') THEN RAISE EXCEPTION 'period'; END IF;
  IF NOT EXISTS(SELECT FROM public.noya_club_checkout_intents WHERE order_num=web AND student_id=member AND status='paid') THEN RAISE EXCEPTION 'intent'; END IF;
  PERFORM * FROM public.noya_club_record_confirmed_payment('',profile,pay||'2',2900,now());
  IF NOT EXISTS(SELECT FROM public.club_subscriptions WHERE prodamus_subscription_id=profile AND end_date=at_time+interval '60 days') THEN RAISE EXCEPTION 'renewal'; END IF;
END;
$test$;
ROLLBACK;
