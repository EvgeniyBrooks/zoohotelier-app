const crypto = require("crypto");

module.exports = async function handler(req, res) {
  try {
    const { initData } = req.body || {};

    if (!initData) {
      return res.status(400).json({
        error: "initData is required"
      });
    }

    const member = require('../lib/noya-browser.cjs').browserUser(initData);
    let user = member, supabaseResponse;
    if (member) {
      // A browser session can only look up an existing member, never upsert a profile.
      const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
      supabaseResponse = await fetch(process.env.NEXT_PUBLIC_SUPABASE_URL +
        '/rest/v1/students?select=id&telegram_id=eq.' + member.id + '&limit=1',
        {headers:{apikey:key, Authorization:'Bearer '+key}, signal:AbortSignal.timeout(10000)});
    } else {
      // ==================================================
      // ПРОВЕРКА TELEGRAM
      // ==================================================

      const params = new URLSearchParams(initData);
      const hash = params.get("hash");

      if (!hash) {
        return res.status(401).json({
          error: "Invalid Telegram data"
        });
      }

      params.delete("hash");

      const dataCheckString = [...params.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, value]) => `${key}=${value}`)
        .join("\n");

      const secretKey = crypto
        .createHmac("sha256", "WebAppData")
        .update(process.env.NOYA_TELEGRAM_BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN)
        .digest();

      const calculatedHash = crypto
        .createHmac("sha256", secretKey)
        .update(dataCheckString)
        .digest("hex");

      if (calculatedHash !== hash) {
        return res.status(401).json({
          error: "Telegram verification failed"
        });
      }

      // ==================================================
      // ПОЛЬЗОВАТЕЛЬ TELEGRAM
      // ==================================================

      user = JSON.parse(
        params.get("user") || "{}"
      );

      if (!user.id) {
        return res.status(400).json({
          error: "Telegram user not found"
        });
      }

      // ==================================================
      // СОХРАНЯЕМ / ОБНОВЛЯЕМ STUDENT
      // ==================================================

      supabaseResponse = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/students?on_conflict=telegram_id`,
        {
          method: "POST",

          headers: {
            "apikey":
              process.env.SUPABASE_SERVICE_ROLE_KEY,

            "Authorization":
              `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,

            "Content-Type":
              "application/json",

            "Prefer":
              "resolution=merge-duplicates,return=representation"
          },

          body: JSON.stringify({
            telegram_id: user.id,

            first_name:
              user.first_name || null,

            last_name:
              user.last_name || null,

            username:
              user.username || null
          })
        }
      );
    }
    const supabaseData =
      await supabaseResponse.json();



    if (!supabaseResponse.ok) {
      console.error(
        "Supabase student error:",
        supabaseData
      );

      return res.status(500).json({
        error: "Failed to save student",
        details: supabaseData
      });
    }

    const student =
      Array.isArray(supabaseData)
        ? supabaseData[0]
        : supabaseData;

    if (!student || !student.id) {
      return res.status(500).json({
        error: "Student was not created"
      });
    }

    // ==================================================
    // ПРОВЕРЯЕМ АДМИНИСТРАТОРА
    // ==================================================

    const adminResponse = await fetch(
      `${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/admins` +
      `?select=id,telegram_id` +
      `&telegram_id=eq.${encodeURIComponent(user.id)}` +
      `&limit=1`,
      {
        headers: {
          "apikey":
            process.env.SUPABASE_SERVICE_ROLE_KEY,

          "Authorization":
            `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`
        }
      }
    );

    const adminData =
      await adminResponse.json();

    if (!adminResponse.ok) {
      console.error(
        "Supabase admin error:",
        adminData
      );

      return res.status(500).json({
        error: "Failed to check admin",
        details: adminData
      });
    }

    const isAdmin =
      !member && Array.isArray(adminData) &&
      adminData.length > 0;

    // ==================================================
    // ПРОВЕРЯЕМ ДОСТУП К КУРСУ
    // ==================================================

    const enrollmentResponse = await fetch(
      `${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/enrollments` +
      `?select=id,status,course_id,cohort_id,access_start_date,access_end_date` +
      `&student_id=eq.${encodeURIComponent(student.id)}` +
      `&status=eq.active` +
      `&limit=10`,
      {
        headers: {
          "apikey":
            process.env.SUPABASE_SERVICE_ROLE_KEY,

          "Authorization":
            `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`
        }
      }
    );

    const enrollmentData =
      await enrollmentResponse.json();

    if (!enrollmentResponse.ok) {
      console.error(
        "Supabase enrollment error:",
        enrollmentData
      );

      return res.status(500).json({
        error: "Failed to check enrollment",
        details: enrollmentData,
        status: enrollmentResponse.status
      });
    }

    const now = new Date();

    const activeEnrollment =
      enrollmentData.find(
        (enrollment) => {

          const start =
            enrollment.access_start_date
              ? new Date(
                  enrollment.access_start_date
                )
              : null;

          const end =
            enrollment.access_end_date
              ? new Date(
                  enrollment.access_end_date
                )
              : null;

          const startOk =
            !start || start <= now;

          const endOk =
            !end || end >= now;

          return startOk && endOk;
        }
      );

    // Paid NOYA CLUB membership grants the full "Управление вниманием" course.
    // The 48-hour trial does NOT grant course access. Separate course enrollments
    // remain intact for existing users.
    const clubResponse = await fetch(
      process.env.NEXT_PUBLIC_SUPABASE_URL + "/rest/v1/noya_verified_club_subscriptions" +
      "?select=status,start_date,end_date&student_id=eq." + encodeURIComponent(student.id) +
      "&status=eq.active&limit=20",
      {headers:{apikey:process.env.SUPABASE_SERVICE_ROLE_KEY,
        Authorization:"Bearer "+process.env.SUPABASE_SERVICE_ROLE_KEY}}
    );
    if (!clubResponse.ok) throw new Error("Club subscription verification failed");
    const clubRows=await clubResponse.json();
    const current=Date.now();
    const paidClubAccess=clubRows.some(s=>s.status==="active" &&
      (!s.start_date||Number.isFinite(Date.parse(s.start_date))&&Date.parse(s.start_date)<=current) &&
      (!s.end_date||Number.isFinite(Date.parse(s.end_date))&&Date.parse(s.end_date)>current));
    // ==================================================
    // ОТВЕТ
    // ==================================================

    return res.status(200).json({

      ok: true,

      user: {
        id: user.id,

        first_name:
          user.first_name,

        last_name:
          user.last_name,

        username:
          user.username
      },

      student: {
        id: student.id
      },

      admin: {
        isAdmin: isAdmin
      },

      access: {
        hasAccess:
          Boolean(activeEnrollment) || paidClubAccess || isAdmin,

        enrollment:
          activeEnrollment || null,
        paidClubAccess
      }

    });

  } catch (error) {

    console.error(error);

    return res.status(500).json({
      error: "Server error",
      details: error.message
    });

  }
};
