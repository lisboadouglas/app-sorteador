import { apiErrorSchema } from '@amigo/shared';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const FRIENDLY: Record<string, string> = {
  unauthenticated: 'Sua sessão expirou. Entre novamente.',
  invalid_credentials: 'Dados de acesso incorretos. Confira e tente de novo.',
  email_not_verified: 'Confirme seu e-mail antes de entrar. Procure a mensagem de confirmação na sua caixa de entrada.',
  validation_error: 'Alguns dados estão inválidos. Confira os campos e tente novamente.',
  rate_limited: 'Muitas tentativas em pouco tempo. Aguarde um instante e tente de novo.',
  signup_closed: 'Os cadastros deste evento estão encerrados.',
  event_full: 'Este evento atingiu o limite de participantes.',
  name_taken: 'Este nome já foi usado neste evento. Escolha outro (por exemplo, acrescente o sobrenome).',
  wish_limit: 'Você já tem 5 ideias de presente. Remova uma para adicionar outra.',
  already_drawn: 'O sorteio deste evento já foi realizado.',
  draw_impossible:
    'Com as restrições atuais não existe sorteio possível. Remova alguma restrição ou ajuste os participantes e tente de novo.',
  too_few_participants: 'É preciso ter pelo menos 3 participantes para sortear.',
  not_drawn: 'O sorteio ainda não foi realizado.',
  not_found: 'Não encontramos o que você procura. O link pode estar incorreto ou o evento já foi encerrado.',
  forbidden: 'Você não tem permissão para fazer isso.',
  network: 'Não foi possível conectar ao servidor. Verifique sua internet e tente de novo.',
  invalid_token: 'Link inválido, expirado ou senha incorreta. Confira a senha ou peça um novo link.',
  file_too_large: 'A foto é grande demais. Use uma imagem de até 5 MB.',
  unsupported_image: 'Formato de imagem não suportado. Use JPEG, PNG ou WebP.',
  already_participating: 'Você já está participando deste evento.',
  exclusions_too_restrictive:
    'Essa restrição deixaria alguém com menos de 2 pessoas possíveis de tirar. Cada pessoa precisa ter ao menos 2 opções; remova alguma restrição.',
  bad_origin: 'A requisição foi bloqueada por segurança. Recarregue a página e tente de novo.',
  unknown: 'Algo deu errado. Tente novamente em instantes.',
};

export function lockedMinutes(err: ApiError, now: number = Date.now()): number | null {
  if (err.code !== 'locked') return null;
  const d = err.details as { lockedUntil?: string } | undefined;
  const until = d?.lockedUntil;
  if (!until) return null;
  const ms = Date.parse(until) - now;
  return Math.max(1, Math.ceil(ms / 60_000));
}

/** Friendly pt-BR message for any thrown value. */
export function friendlyMessage(err: unknown): string {
  if (!(err instanceof ApiError)) return FRIENDLY.unknown!;
  if (err.code === 'locked') {
    const m = lockedMinutes(err);
    return m
      ? `Acesso bloqueado por excesso de tentativas. Tente novamente em ${m} ${m === 1 ? 'minuto' : 'minutos'} ou redefina seu PIN por e-mail.`
      : 'Acesso bloqueado por excesso de tentativas. Tente novamente mais tarde ou redefina seu PIN por e-mail.';
  }
  if (err.code === 'validation_error' && err.status === 422) return FRIENDLY.validation_error!;
  return FRIENDLY[err.code] ?? (err.status >= 500 ? FRIENDLY.unknown! : FRIENDLY[`status_${err.status}`] ?? FRIENDLY.unknown!);
}

interface Options {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  form?: FormData;
}

type UnauthorizedHandler = (path: string) => void;
let onUnauthorized: UnauthorizedHandler | null = null;
/** Registered by the organizer session: called on any 401 so the app can send the user to the login. */
export function setUnauthorizedHandler(fn: UnauthorizedHandler | null) {
  onUnauthorized = fn;
}

export async function api<T = void>(path: string, opts: Options = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  let body: BodyInit | undefined;
  if (opts.form) body = opts.form;
  else if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }
  let res: Response;
  try {
    res = await fetch(`${import.meta.env.BASE_URL}api${path}`, { method: opts.method ?? 'GET', headers, body, credentials: 'same-origin' });
  } catch {
    throw new ApiError(0, 'network', FRIENDLY.network!);
  }
  if (res.status === 204) return undefined as T;
  let data: unknown = null;
  const text = await res.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (res.status === 401) onUnauthorized?.(path);
  if (!res.ok) {
    const parsed = apiErrorSchema.safeParse(data);
    if (parsed.success) {
      const extra = (data as Record<string, unknown>).lockedUntil;
      const details = parsed.data.details ?? (extra !== undefined ? { lockedUntil: extra } : undefined);
      throw new ApiError(res.status, parsed.data.code, parsed.data.message, details);
    }
    throw new ApiError(res.status, 'unknown', FRIENDLY.unknown!);
  }
  return data as T;
}
