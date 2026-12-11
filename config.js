/* ============================================================
   تواصل — إعدادات الاتصال
   ============================================================

   الحاجتين اللي تحت دول بس اللي بتغيّرهم.
   بتجيبهم من مشروعك في Supabase:
     Project Settings ← API
       SUPABASE_URL      = Project URL        (شكله: https://xxxxx.supabase.co)
       SUPABASE_ANON_KEY = anon public key    (نص طويل بيبدأ بـ eyJ...)

   مفتاح الـ anon مش سر: ده المفتاح اللي المتصفح بيستخدمه، واللي
   بيحمي البيانات فعليًا هو الصلاحيات (RLS) اللي في supabase/schema.sql.
   المفتاح التاني (service_role) متحطّهوش هنا أبدًا.
   ============================================================ */

window.TWASOL_CONFIG = {
  SUPABASE_URL: "https://YOUR-PROJECT-REF.supabase.co",
  SUPABASE_ANON_KEY: "YOUR-ANON-PUBLIC-KEY"
};
