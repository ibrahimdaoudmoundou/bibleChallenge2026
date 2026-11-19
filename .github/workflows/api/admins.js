// Gestion des administrateurs (réservée au super administrateur).
//   POST /api/admins  { action: 'create', email, password, role }   → crée le compte (ou donne l'accès à un compte existant)
//   POST /api/admins  { action: 'set_password', user_id, password } → nouveau mot de passe pour un administrateur
// L'appelant est identifié par son jeton de connexion (Authorization: Bearer …).
// Les mots de passe ne sont ni enregistrés ni journalisés ici : ils sont transmis directement au service d'authentification.
import { createClient } from "@supabase/supabase-js";

const json = (res, code, body) => res.status(code).json(body);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default async function handler(req, res) {
  if (req.method !== "POST") return json(res, 405, { error: "Méthode non autorisée." });
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) return json(res, 500, { error: "Configuration du serveur incomplète." });
  const sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

  // 1. Qui appelle ? (doit être super administrateur)
  const jwt = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!jwt) return json(res, 401, { error: "Connectez-vous d'abord." });
  const { data: who, error: whoErr } = await sb.auth.getUser(jwt);
  if (whoErr || !who?.user) return json(res, 401, { error: "Session expirée : reconnectez-vous." });
  const { data: me } = await sb.from("admins").select("role").eq("user_id", who.user.id).maybeSingle();
  if (!me || me.role !== "super") return json(res, 403, { error: "Action réservée au super administrateur." });
  const callerEmail = who.user.email || "";

  let body = req.body || {};
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
  const log = (action, details) => sb.from("admin_logs").insert({ admin_email: callerEmail, challenge_id: null, action, details });

  try {
    if (body.action === "create") {
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      const role = body.role === "super" ? "super" : "admin";
      if (!EMAIL.test(email)) return json(res, 400, { error: "Adresse e-mail invalide." });

      // Compte déjà existant ? On lui donne seulement l'accès (son mot de passe ne change pas).
      let userId = null; let existing = false;
      for (let page = 1; page <= 20 && !userId; page++) {
        const { data, error } = await sb.auth.admin.listUsers({ page, perPage: 200 });
        if (error) throw error;
        const u = data.users.find((x) => String(x.email || "").toLowerCase() === email);
        if (u) { userId = u.id; existing = true; }
        if (data.users.length < 200) break;
      }
      if (!userId) {
        if (password.length < 8) return json(res, 400, { error: "Le mot de passe de départ doit contenir au moins 8 caractères." });
        const { data, error } = await sb.auth.admin.createUser({ email, password, email_confirm: true });
        if (error) return json(res, 400, { error: "Création du compte impossible : " + error.message });
        userId = data.user.id;
      }
      const { error: insErr } = await sb.from("admins")
        .upsert({ user_id: userId, email, role, created_by: callerEmail }, { onConflict: "user_id" });
      if (insErr) throw insErr;
      await log("admin_ajoute", { email, role: role === "super" ? "super administrateur" : "administrateur" });
      return json(res, 200, { ok: true, existing });
    }

    if (body.action === "set_password") {
      const password = String(body.password || "");
      if (password.length < 8) return json(res, 400, { error: "Le mot de passe doit contenir au moins 8 caractères." });
      const { data: target } = await sb.from("admins").select("user_id, email").eq("user_id", body.user_id).maybeSingle();
      if (!target) return json(res, 404, { error: "Administrateur introuvable." });
      const { error } = await sb.auth.admin.updateUserById(target.user_id, { password });
      if (error) return json(res, 400, { error: "Changement impossible : " + error.message });
      await log("admin_mot_de_passe", { email: target.email });
      return json(res, 200, { ok: true });
    }

    return json(res, 400, { error: "Action inconnue." });
  } catch (e) {
    console.error(e);
    return json(res, 500, { error: "Erreur du serveur. Réessayez dans un instant." });
  }
}
