export interface EmailContent {
  subject: string;
  text: string;
  html: string;
}

export interface DrawEmailParams {
  participantName: string;
  eventName: string;
  /** YYYY-MM-DD */
  eventDate: string;
  /** BRL, null/undefined when the organizer did not set a value */
  giftValue?: number | null;
  link: string;
}

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]!);
}

export function formatDateBr(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : isoDate;
}

export function formatBrl(value: number): string {
  const fixed = value.toFixed(2);
  const [int = '0', cents = '00'] = fixed.split('.');
  return `R$ ${int.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${cents}`;
}

interface Layout {
  subject: string;
  heading: string;
  paragraphs: string[];
  button?: { label: string; link: string };
  footer?: string;
}

function render(l: Layout): EmailContent {
  const text = [
    l.heading,
    '',
    ...l.paragraphs,
    ...(l.button ? ['', `${l.button.label}: ${l.button.link}`] : []),
    '',
    l.footer ?? 'Sorteador',
  ].join('\n');

  const p = 'margin:0 0 14px;font-size:16px;line-height:1.5;color:#333333;';
  const html = [
    '<!DOCTYPE html>',
    '<html lang="pt-BR"><body style="margin:0;padding:24px;background:#f6f3ee;font-family:Arial,Helvetica,sans-serif;">',
    '<div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;padding:28px;">',
    `<h1 style="margin:0 0 18px;font-size:22px;color:#b3261e;">${escapeHtml(l.heading)}</h1>`,
    ...l.paragraphs.map((x) => `<p style="${p}">${escapeHtml(x)}</p>`),
    ...(l.button
      ? [
          `<p style="margin:22px 0;"><a href="${escapeHtml(l.button.link)}" style="display:inline-block;background:#b3261e;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:bold;">${escapeHtml(l.button.label)}</a></p>`,
          `<p style="${p}font-size:13px;color:#666666;">Se o botão não funcionar, copie este endereço no navegador:<br>${escapeHtml(l.button.link)}</p>`,
        ]
      : []),
    `<p style="margin:22px 0 0;font-size:13px;color:#888888;">${escapeHtml(l.footer ?? 'Sorteador')}</p>`,
    '</div></body></html>',
  ].join('\n');

  return { subject: l.subject, text, html };
}

export function organizerVerifyEmail({ link }: { link: string }): EmailContent {
  return render({
    subject: 'Confirme seu e-mail',
    heading: 'Bem-vindo ao Sorteador!',
    paragraphs: [
      'Para ativar sua conta de organizador, confirme seu e-mail pelo botão abaixo.',
      'O link vale por 24 horas. Se você não criou uma conta, pode ignorar esta mensagem.',
    ],
    button: { label: 'Confirmar e-mail', link },
  });
}

export function organizerPasswordReset({ link }: { link: string }): EmailContent {
  return render({
    subject: 'Redefinir sua senha',
    heading: 'Redefinição de senha',
    paragraphs: [
      'Recebemos um pedido para redefinir a senha da sua conta de organizador.',
      'O link vale por 1 hora e só pode ser usado uma vez. Se não foi você, pode ignorar esta mensagem.',
    ],
    button: { label: 'Escolher nova senha', link },
  });
}

export function participantPinReset({ eventName, link }: { eventName: string; link: string }): EmailContent {
  return render({
    subject: 'Redefinir seu PIN',
    heading: 'Redefinição de PIN',
    paragraphs: [
      `Recebemos um pedido para redefinir seu PIN no amigo oculto "${eventName}".`,
      'O link vale por 1 hora e só pode ser usado uma vez. Se não foi você, pode ignorar esta mensagem.',
    ],
    button: { label: 'Escolher novo PIN', link },
  });
}

function drawDetails(p: DrawEmailParams): string {
  const parts = [`Data da festa: ${formatDateBr(p.eventDate)}.`];
  if (p.giftValue != null) parts.push(`Valor do presente: ${formatBrl(p.giftValue)}.`);
  return parts.join(' ');
}

export function drawDoneEmail(p: DrawEmailParams): EmailContent {
  return render({
    subject: 'O sorteio saiu!',
    heading: `Olá, ${p.participantName}!`,
    paragraphs: [
      `O sorteio do amigo oculto "${p.eventName}" foi realizado.`,
      drawDetails(p),
      'Entre no app com seu nome e PIN para descobrir quem você tirou e ver a lista de desejos.',
    ],
    button: { label: 'Ver meu amigo oculto', link: p.link },
  });
}

export function drawRedoneEmail(p: DrawEmailParams): EmailContent {
  return render({
    subject: 'Novo sorteio realizado',
    heading: `Olá, ${p.participantName}!`,
    paragraphs: [
      `O sorteio do amigo oculto "${p.eventName}" foi refeito, então o seu amigo oculto mudou.`,
      drawDetails(p),
      'Entre no app com seu nome e PIN para ver quem você tirou agora e desconsidere o resultado anterior.',
    ],
    button: { label: 'Ver meu novo amigo oculto', link: p.link },
  });
}
