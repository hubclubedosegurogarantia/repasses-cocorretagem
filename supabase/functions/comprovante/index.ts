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

const money = (n: number) => "R$ " + Number(n || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dataBR = (iso: string | null) => (iso ? String(iso).slice(0, 10).split("-").reverse().join("/") : "");
const FONTE = "font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

// Modelo "Premium": faixa azul com a logo, cartão com o valor e o selo, um cartão por parcela e o total numa barra azul
function montarEmail(o: { pago: boolean; razao: string; total: number; quando: string; variasDatas: boolean; mensagem: string; arquivo: string;
  linhas: { apolice: string; seguradora: string; tomador: string; valor: number; parcela: string; pg: string | null }[] }) {
  const corpo = esc(o.mensagem).split(/\n{2,}/).map((par) => `<p style="margin:0 0 12px">${par.replace(/\n/g, "<br>")}</p>`).join("");
  const selo = o.pago
    ? `<div style="display:inline-block;background:#DDEFEA;color:#086256;font-weight:800;font-size:12px;letter-spacing:.1em;border-radius:999px;padding:6px 12px">&#10003; PAGO</div>`
    : `<div style="display:inline-block;background:#FBEFD8;color:#9A5B00;font-weight:800;font-size:12px;letter-spacing:.1em;border-radius:999px;padding:6px 12px">A PAGAR</div>`;
  const quando = o.pago && o.quando ? `<div style="font-size:13px;color:#5A6679;margin-top:8px">${o.variasDatas ? "de" : "em"} <b style="color:#0D1E36">${esc(o.quando)}</b></div>` : "";
  const cartoes = o.linhas.map((l) => `<tr><td style="padding:0 0 10px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#ffffff;border:1px solid #E6EAF0;border-left:4px solid #B99269;border-radius:10px"><tr>
    <td style="padding:12px 14px"><div style="font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:#8A6740;font-weight:700">${esc([l.seguradora, l.parcela].filter(Boolean).join(" · "))}${o.variasDatas && l.pg ? ` · PAGA EM ${dataBR(l.pg)}` : ""}</div>
      <div style="font-size:15px;font-weight:800;color:#022D5B;margin-top:2px">Apólice ${esc(l.apolice)}</div>
      <div style="font-size:12.5px;color:#5A6679;margin-top:2px">Tomador: ${esc(l.tomador)}</div></td>
    <td align="right" style="padding:12px 14px;font-size:16px;font-weight:800;color:#0D1E36;white-space:nowrap">${money(l.valor)}</td></tr></table></td></tr>`).join("");
  const n = o.linhas.length;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#E9EDF2;${FONTE}">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#E9EDF2;padding:24px 10px"><tr><td align="center">
<table role="presentation" width="600" cellspacing="0" cellpadding="0" style="width:600px;max-width:100%;background:#F4F5F7;border-radius:18px;overflow:hidden">
<tr><td style="background:#032E5B;padding:26px 30px 70px">
  ${LOGO ? `<img src="${LOGO}" width="170" alt="Clube do Seguro Garantia" style="display:block;border:0;width:170px;height:auto">` : `<div style="color:#ffffff;font-size:18px;font-weight:700">Clube do Seguro Garantia</div>`}
  <div style="font-size:12px;letter-spacing:.18em;text-transform:uppercase;color:#C7A887;font-weight:700;margin-top:26px">${o.pago ? "Demonstrativo de pagamento de comissão" : "Demonstrativo de comissão a pagar"}</div>
  <div style="font-size:15px;color:#ffffff;margin-top:8px;font-weight:600">${esc(o.razao)}</div></td></tr>
<tr><td style="padding:0 22px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:-48px;background:#ffffff;border-radius:14px;box-shadow:0 12px 30px rgba(2,45,91,.14)"><tr>
  <td style="padding:20px 22px"><div style="font-size:12px;color:#5A6679">${o.pago ? "Valor pago" : "Valor a pagar"}</div><div style="font-size:32px;font-weight:800;color:#022D5B;letter-spacing:-.5px;white-space:nowrap">${money(o.total)}</div></td>
  <td align="right" style="padding:20px 22px">${selo}${quando}</td></tr></table></td></tr>
<tr><td style="padding:22px 30px 6px;font-size:14.5px;line-height:1.6;color:#0D1E36">${corpo}</td></tr>
<tr><td style="padding:6px 22px 0"><table role="presentation" width="100%" cellspacing="0" cellpadding="0">${cartoes}</table></td></tr>
<tr><td style="padding:4px 22px 0"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#032E5B;border-radius:10px"><tr>
  <td style="padding:14px 16px;color:#C7A887;font-size:12px;letter-spacing:.12em;text-transform:uppercase;font-weight:700">${o.pago ? "Total pago" : "Total a pagar"} · ${n} parcela${n > 1 ? "s" : ""}</td>
  <td align="right" style="padding:14px 16px;color:#ffffff;font-size:18px;font-weight:800;white-space:nowrap">${money(o.total)}</td></tr></table></td></tr>
<tr><td style="padding:18px 30px 24px;font-size:14px;line-height:1.6;color:#0D1E36">&#128206; O demonstrativo ${o.pago ? "de pagamento " : ""}em PDF segue em anexo.<br>Qualquer dúvida, é só responder este e-mail.<br><br>Atenciosamente,<br><b>Clube do Seguro Garantia</b></td></tr>
<tr><td style="padding:0 30px 22px;font-size:11.5px;color:#6B7686;text-align:center">Especialistas em Seguro Garantia. Parceiros do corretor de seguros.</td></tr>
</table></td></tr></table></body></html>`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return erro("Use POST.", 405);
  const eu = await quemChama(req);
  if (!eu) return erro("Acesso não autorizado.", 401);

  // deno-lint-ignore no-explicit-any
  let b: any;
  try { b = await req.json(); } catch { return erro("Corpo inválido."); }
  const previa = b.previa === true;   // só monta o e-mail para a pré-visualização no app (não envia nada)
  const ids: string[] = Array.isArray(b.parcela_ids) ? [...new Set<string>(b.parcela_ids.filter((x: unknown) => typeof x === "string"))] : [];
  const para = String(b.para || "").trim().toLowerCase();
  const copia: string[] = [...new Set<string>((Array.isArray(b.copia) ? b.copia : []).map((x: unknown) => String(x).trim().toLowerCase()))]
    .filter((x) => emailOk(x) && x !== para);
  const assunto = String(b.assunto || "").replace(/[\r\n]+/g, " ").trim().slice(0, 200);
  const mensagem = String(b.mensagem || "").replace(/\r\n/g, "\n").trim().slice(0, 6000);
  const pdf = String(b.pdf_base64 || "").replace(/^data:application\/pdf;[^,]*,/, "");
  const arquivo = String(b.arquivo || "Demonstrativo_de_Pagamento").replace(/[^A-Za-z0-9_-]+/g, "_").slice(0, 120) + ".pdf";
  if (!ids.length || ids.length > 200) return erro("Informe as parcelas do demonstrativo.");
  if (!previa) {
    if (!emailOk(para)) return erro("E-mail do corretor inválido.");
    if (copia.length > 8) return erro("Coloque no máximo 8 e-mails em cópia.");
    if (!assunto || !mensagem) return erro("Preencha o assunto e a mensagem.");
    if (!pdf || pdf.length > 7_000_000) return erro("PDF do demonstrativo ausente ou grande demais.");
  }
  const key = env("RESEND_API_KEY");
  if (!previa && !key) return erro("O envio de e-mail ainda não está configurado (falta RESEND_API_KEY).", 503);

  // confere as parcelas no banco: mesmo corretor, Clube líder, sem fluxo direto
  const { data: ps, error } = await admin.from("parcelas")
    .select("id, numero, valor, pago, data_pagamento, cocorretagens(id, apolice, seguradora, tomador, parcelas_qtd, corretor, corretor_cnpj, lider, fluxo_direto)")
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
  const pago = ps.every((p) => p.pago);
  const quando = !datas.length ? "" : datas.length === 1 ? dataBR(datas[0]) : `${dataBR(datas[0])} a ${dataBR(datas[datas.length - 1])}`;
  const razao = String(c0.corretor || "").toLocaleUpperCase("pt-BR");
  const linhas = [...ps].sort((a, b) => String(coc(a).apolice).localeCompare(String(coc(b).apolice)) || a.numero - b.numero).map((p) => {
    const c = coc(p);
    return { apolice: c.apolice || "s/ nº", seguradora: c.seguradora || "", tomador: c.tomador || "—", valor: Number(p.valor || 0),
      parcela: (c.parcelas_qtd || 1) > 1 ? `Parcela ${p.numero}/${c.parcelas_qtd}` : "Parcela única", pg: p.data_pagamento };
  });
  const html = montarEmail({ pago, razao, total, quando, variasDatas: datas.length > 1, linhas, mensagem: mensagem || "", arquivo });
  if (previa) return json({ ok: true, html });
  const texto = [mensagem, "", ...linhas.map((l) => `• Apólice ${l.apolice} · ${l.parcela}${l.seguradora ? " · " + l.seguradora : ""} · Tomador: ${l.tomador} · ${money(l.valor)}`),
    `${pago ? "Total pago" : "Total a pagar"}: ${money(total)}`, "", "O demonstrativo em PDF segue em anexo.", "Qualquer dúvida, é só responder este e-mail.", "",
    "Atenciosamente,", "Clube do Seguro Garantia"].join("\n");

  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: REMETENTE, to: [para], cc: copia.length ? copia : undefined, reply_to: RESPONDER,
      subject: assunto, html, text: texto, attachments: [{ filename: arquivo, content: pdf }],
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
