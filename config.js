/* ============================================================
   تواصل — إعدادات الاتصال
   ============================================================

   الحاجتين اللي تحت دول مربوطين بمشروع Supabase بتاع تواصل.
   لو غيّرت المشروع، بتجيب القيم الجديدة من:
     Project Settings ← API Keys

     SUPABASE_URL          = Project URL   (https://xxxxx.supabase.co)
     SUPABASE_ANON_KEY     = Publishable key (بيبدأ بـ sb_publishable_...)
                             أو المفتاح القديم anon public (بيبدأ بـ eyJ...)

   مفتاح الـ publishable مش سر: ده المفتاح اللي المتصفح بيستخدمه،
   واللي بيحمي البيانات فعليًا هو الصلاحيات (RLS) اللي في schema.sql.
   المفتاح التاني (secret / service_role) متحطّهوش هنا أبدًا.
   ============================================================ */

window.TWASOL_CONFIG = {
  SUPABASE_URL: "https://ttkfemyidxsyqewkppjv.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_87G_SvCChaIoBqRWtR6KrQ_bHqDdwvA"
};
