/*
 * Breeze Zone — public site configuration.
 *
 * Supabase values are intentionally EMPTY: until they are filled in, the
 * booking form runs in WhatsApp fallback mode and nothing is saved to a
 * database (the form tells the customer exactly that).
 *
 * To switch on database bookings, copy assets/config.example.js over
 * this file and fill in the Project URL + anon (publishable) key from
 * Supabase -> Settings -> API. NEVER put the service_role key here.
 * See docs/SETUP.md.
 */
window.BZ_CONFIG = {
  supabaseUrl: "https://vxkntttdxddemgvjqnvy.supabase.co",
  supabaseAnonKey: "sb_publishable_SOHb5GYoWgE4OruEdNNm7A_1KWoyk4h",
  bookingBucket: "booking-photos",
  whatsappNumber: "971543026312",
  maxPhotoBytes: 10485760
};
