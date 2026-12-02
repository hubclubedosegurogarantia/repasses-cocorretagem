// Repasses de Cocorretagem · função "comprovante"
// Envia ao corretor parceiro, por e-mail, o Demonstrativo de Pagamento gerado no app (PDF em anexo),
// com o assunto e a mensagem que a pessoa revisou na tela, e registra o envio na tabela "comprovantes".
//
// Corpo: { parcela_ids: uuid[], para: string, copia?: string[], assunto: string, mensagem: string,
//          pdf_base64: string, arquivo: string }
// Só pessoas da lista de autorizados podem enviar. As parcelas podem ser de várias apólices, mas
// todas do mesmo corretor, de apólices em que o Clube é o líder (o Clube paga) e sem fluxo direto.
//
// Remetente: EMAIL_COMISSAO (padrão: comissao@clubedosegurogarantia.com.br, no domínio já verificado
// no Resend). As respostas do corretor vão para EMAIL_COMISSAO_RESPOSTA (padrão: marcelo.queiroz@).
// Usa SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY (padrão) e RESEND_API_KEY.

import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const env = (k: string) => Deno.env.get(k) ?? "";
const SUPABASE_URL = env("SUPABASE_URL");
const admin = createClient(SUPABASE_URL, env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
const REMETENTE = env("EMAIL_COMISSAO") || "Clube do Seguro Garantia · Comissões <comissao@clubedosegurogarantia.com.br>";
// as respostas do corretor vão para uma caixa que já existe (padrão: Marcelo)
// logo do Clube, servida pelo próprio site do Hub (APP_URL é o mesmo secret dos lembretes)
const LOGO = env("APP_URL") ? env("APP_URL").replace(/\/?$/, "/") + "icons/logo-clube.png" : "";
const RESPONDER = (env("EMAIL_COMISSAO_RESPOSTA") || "marcelo.queiroz@clubedosegurogarantia.com.br").trim();

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const erro = (mensagem: string, status = 400) => json({ erro: mensagem }, status);
const emailOk = (e: string) => /^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/.test(e);
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const soDig = (s: unknown) => String(s ?? "").replace(/\D/g, "");
const chave = (c: { corretor_cnpj?: string | null; corretor?: string | null }) =>
  soDig(c.corretor_cnpj).length === 14 ? soDig(c.corretor_cnpj) : String(c.corretor ?? "").trim().toLowerCase();

async function quemChama(req: Request) {
  const userClient = createClient(SUPABASE_URL, env("SUPABASE_ANON_KEY"), {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } }, auth: { persistSession: false },
  });
  const { data } = await userClient.auth.getUser();
  const email = data.user?.email?.toLowerCase();
  if (!email) return null;
  const { data: a } = await admin.from("autorizados").select("email").eq("email", email).maybeSingle();
  return a ? { email } : null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return erro("Use POST.", 405);
  const eu = await quemChama(req);
  if (!eu) return erro("Acesso não autorizado.", 401);

  // deno-lint-ignore no-explicit-any
  let b: any;
  try { b = await req.json(); } catch { return erro("Corpo inválido."); }
  const ids: string[] = Array.isArray(b.parcela_ids) ? [...new Set<string>(b.parcela_ids.filter((x: unknown) => typeof x === "string"))] : [];
  const para = String(b.para || "").trim().toLowerCase();
  const copia: string[] = [...new Set<string>((Array.isArray(b.copia) ? b.copia : []).map((x: unknown) => String(x).trim().toLowerCase()))]
    .filter((x) => emailOk(x) && x !== para);
  const assunto = String(b.assunto || "").replace(/[\r\n]+/g, " ").trim().slice(0, 200);
  const mensagem = String(b.mensagem || "").replace(/\r\n/g, "\n").trim().slice(0, 6000);
  const pdf = String(b.pdf_base64 || "").replace(/^data:application\/pdf;[^,]*,/, "");
  const arquivo = String(b.arquivo || "Demonstrativo_de_Pagamento").replace(/[^A-Za-z0-9_-]+/g, "_").slice(0, 120) + ".pdf";
  if (!ids.length || ids.length > 200) return erro("Informe as parcelas do demonstrativo.");
  if (!emailOk(para)) return erro("E-mail do corretor inválido.");
  if (copia.length > 8) return erro("Coloque no máximo 8 e-mails em cópia.");
  if (!assunto || !mensagem) return erro("Preencha o assunto e a mensagem.");
  if (!pdf || pdf.length > 7_000_000) return erro("PDF do demonstrativo ausente ou grande demais.");

  const key = env("RESEND_API_KEY");
  if (!key) return erro("O envio de e-mail ainda não está configurado (falta RESEND_API_KEY).", 503);

  // confere as parcelas no banco: mesmo corretor, Clube líder, sem fluxo direto
  const { data: ps, error } = await admin.from("parcelas")
    .select("id, valor, pago, data_pagamento, cocorretagens(corretor, corretor_cnpj, lider, fluxo_direto)")
    .in("id", ids);
  if (error) return erro("Não foi possível ler as parcelas.", 500);
  if (!ps || ps.length !== ids.length) return erro("Alguma parcela não foi encontrada.");
  // deno-lint-ignore no-explicit-any
  const coc = (p: any) => (Array.isArray(p.cocorretagens) ? p.cocorretagens[0] : p.cocorretagens);
  const c0 = coc(ps[0]);
  if (ps.some((p) => chave(coc(p)) !== chave(c0))) return erro("O demonstrativo é de um corretor por vez.");
  if (ps.some((p) => coc(p).lider === "parceira")) return erro("O envio é só para o que o Clube paga ao corretor.");
  if (ps.some((p) => coc(p).fluxo_direto)) return erro("Apólice em fluxo direto não tem pagamento do Clube.");
  const total = Math.round(ps.reduce((s, p) => s + Number(p.valor || 0), 0) * 100) / 100;
  const datas = [...new Set(ps.map((p) => p.data_pagamento).filter(Boolean))].sort();

  const corpo = esc(mensagem).split(/\n{2,}/).map((par) => `<p style="margin:0 0 14px">${par.replace(/\n/g, "<br>")}</p>`).join("");
  const html = `<!doctype html><html><body style="margin:0;background:#F4F5F7;font-family:Segoe UI,Arial,sans-serif">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#F4F5F7;padding:24px 12px"><tr><td align="center">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#ffffff;border-radius:12px;overflow:hidden">
    <tr><td style="background:#032E5B;padding:18px 26px 16px;border-bottom:3px solid #B99269">
      ${LOGO ? `<img src="${LOGO}" width="210" height="59" alt="Clube do Seguro Garantia" style="display:block;border:0;width:210px;height:auto;max-width:100%">` : `<div style="color:#C7A887;font-size:11px;letter-spacing:.16em;text-transform:uppercase;font-weight:600">Clube do Seguro Garantia</div>`}
      <div style="color:#ffffff;font-size:17px;font-weight:600;margin-top:12px;letter-spacing:.04em">${/A PAGAR/.test(assunto) ? "DEMONSTRATIVO DE COMISSÃO A PAGAR" : "DEMONSTRATIVO DE PAGAMENTO DE COMISSÃO"}</div></td></tr>
    <tr><td style="padding:22px 26px 8px;color:#0D1E36;font-size:14px;line-height:1.6">${corpo}</td></tr>
    <tr><td style="padding:0 26px 22px"><div style="border:1px solid #DCE1E8;border-radius:8px;padding:10px 12px;color:#5A6679;font-size:12px">📎 ${esc(arquivo)} · em anexo</div></td></tr>
    <tr><td style="padding:14px 26px 20px;border-top:1px solid #E6EAF0;color:#5A6679;font-size:12px">Especialistas em Seguro Garantia. Parceiros do corretor de seguros.</td></tr>
  </table></td></tr></table></body></html>`;

  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: REMETENTE, to: [para], cc: copia.length ? copia : undefined, reply_to: RESPONDER,
      subject: assunto, html, text: mensagem, attachments: [{ filename: arquivo, content: pdf }],
    }),
  });
  if (!r.ok) {
    const t = await r.text();
    console.error("resend", r.status, t);
    return erro(r.status === 403 || r.status === 422 ? "O serviço de e-mail recusou o envio. Confira os endereços." : `Falha no envio do e-mail (${r.status}).`, 502);
  }
  const rid = (await r.json().catch(() => ({})))?.id ?? null;
  const { error: e2 } = await admin.from("comprovantes").insert({
    parcela_ids: ids, valor: total, para, copia: copia.length ? copia : null, enviado_por: eu.email, resend_id: rid,
    corretor: c0.corretor, data_pagamento: datas.length ? datas[datas.length - 1] : null, assunto,
  });
  if (e2) console.error("registro do envio", e2);
  return json({ ok: true, para, copia, valor: total, registrado: !e2 });
});
