/** Policy applies only to native source pages, never to metadata or TorBox. */
export type SourceCode = 'OK' | 'EMPTY' | 'NO_TITLE' | 'BLOCKED' | 'RATE_LIMITED' | 'RECOVERING' | 'DNS_ERROR' | 'TLS_ERROR' | 'TIMEOUT' | 'CANCELLED' | 'QUEUE_TIMEOUT' | 'QUEUE_FULL' | 'BUDGET_EXHAUSTED' | 'UNSUPPORTED_LINKS' | 'LAYOUT_UNRECOGNIZED' | 'HTTP_ERROR' | 'NETWORK_ERROR' | 'REDIRECT_BLOCKED' | 'RESPONSE_TOO_LARGE' | 'PARSE_ERROR' | 'BUSY' | 'BROWSER_UNAVAILABLE';
const messages: Record<SourceCode, string> = {
    OK: 'Consulta concluída.', EMPTY: 'Nenhum candidato aceito nas páginas consultadas.', NO_TITLE: 'Título indisponível nos metadados.', BROWSER_UNAVAILABLE: 'Leitor opcional indisponível. Confira a instalação local do navegador ou use a leitura HTTP padrão.',
    BLOCKED: 'Acesso bloqueado (HTTP 403 ou proteção anti-bot).', RATE_LIMITED: 'A fonte limitou consultas (HTTP 429).', RECOVERING: 'Fonte em recuperação; aguarde a próxima tentativa permitida.',
    DNS_ERROR: 'Não foi possível resolver o DNS da fonte.', TLS_ERROR: 'Falha na verificação do certificado HTTPS.', TIMEOUT: 'Tempo de busca esgotado.', CANCELLED: 'Consulta cancelada.',
    QUEUE_TIMEOUT: 'Prazo esgotado enquanto aguardava na fila.', QUEUE_FULL: 'Fila da fonte cheia; nenhuma nova consulta foi iniciada.', BUDGET_EXHAUSTED: 'Orçamento de acessos da busca esgotado.',
    UNSUPPORTED_LINKS: 'Fonte usa links intermediários ainda não suportados.', LAYOUT_UNRECOGNIZED: 'Formato da página não reconhecido; resultado vazio não comprovado.', HTTP_ERROR: 'Serviço da fonte indisponível.',
    NETWORK_ERROR: 'Falha de conexão com a fonte.', REDIRECT_BLOCKED: 'Redirecionamento fora dos caminhos permitidos.', RESPONSE_TOO_LARGE: 'Página excede o limite de leitura.', PARSE_ERROR: 'Resposta pública inválida.', BUSY: 'Limite de buscas simultâneas atingido.',
};
export class SourceFailure extends Error {
    constructor(readonly code: SourceCode, readonly httpStatus?: number, readonly retryAt?: number) { super(messages[code]); this.name = 'SourceFailure'; }
}
export function sourceFailure(error: unknown, signal?: AbortSignal, queued = false): SourceFailure {
    if (error instanceof SourceFailure)
        return error;
    if (signal?.aborted)
        return new SourceFailure(signal.reason?.name === 'TimeoutError' ? (queued ? 'QUEUE_TIMEOUT' : 'TIMEOUT') : 'CANCELLED');
    const e = error as {
        name?: string;
        code?: unknown;
        cause?: {
            code?: unknown;
        };
    };
    const code = typeof e?.cause?.code==='string'?e.cause.code:typeof e?.code==='string'?e.code:'';
    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || e?.name === 'DnsRecoveryError')
        return new SourceFailure('DNS_ERROR');
    if (code.includes('CERT') || code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE')
        return new SourceFailure('TLS_ERROR');
    if (['ETIMEDOUT','ESOCKETTIMEDOUT','UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT'].includes(code))
        return new SourceFailure('TIMEOUT');
    if (e?.name === 'TimeoutError')
        return new SourceFailure('TIMEOUT');
    if (e?.name === 'AbortError')
        return new SourceFailure('CANCELLED');
    return new SourceFailure('NETWORK_ERROR');
}
export function retryAfter(value: string | null, now = Date.now()): number | undefined {
    if (!value?.trim())
        return;
    if (/^\d+(?:\.\d+)?$/.test(value.trim())) {
        const date = now + Number(value) * 1000;
        return Number.isFinite(date) && date <= 8640000000000000 ? date : undefined;
    }
    // Date.parse accepts "-1" as a calendar date, which is not an HTTP date.
    if (!/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*,?\s/i.test(value.trim())) return;
    const date = Date.parse(value);
    return Number.isFinite(date) && date > now ? date : undefined;
}
interface Waiting {
    signal: AbortSignal;
    resolve: (release: () => void) => void;
    reject: (error: SourceFailure) => void;
    abort: () => void;
}
interface State {
    active: number;
    queue: Waiting[];
    nextStart: number;
    retryAt: number;
    failures: number;
    timer?: ReturnType<typeof setTimeout>;
}
export interface PolicyOptions {
    concurrency?: number;
    maxQueue?: number;
    intervalMs?: number;
    backoffMs?: number;
    blockedMs?: number;
    now?: () => number;
}
export class SourcePolicy {
    private states = new Map<string, State>();
    private readonly now: () => number;
    readonly concurrency: number;
    readonly maxQueue: number;
    readonly intervalMs: number;
    constructor(private readonly options: PolicyOptions = {}) { this.now = options.now || Date.now; this.concurrency = options.concurrency ?? 2; this.maxQueue = options.maxQueue ?? 32; this.intervalMs = options.intervalMs ?? 250; }
    private state(id: string) { let s = this.states.get(id); if (!s) {
        s = { active: 0, queue: [], nextStart: 0, retryAt: 0, failures: 0 };
        this.states.set(id, s);
    } return s; }
    recovery(id: string) { return this.state(id).retryAt > this.now() ? this.state(id).retryAt : undefined; }
    private drain(id: string) {
        const s = this.state(id);
        if (s.timer) {
            clearTimeout(s.timer);
            s.timer = undefined;
        }
        if (s.retryAt > this.now()) {
            for (const w of s.queue.splice(0)) {
                w.signal.removeEventListener('abort', w.abort);
                w.reject(new SourceFailure('RECOVERING', undefined, s.retryAt));
            }
            return;
        }
        while (s.active < this.concurrency && s.queue.length) {
            const wait = s.nextStart - this.now();
            if (wait > 0) {
                s.timer = setTimeout(() => this.drain(id), wait);
                return;
            }
            const w = s.queue.shift()!;
            w.signal.removeEventListener('abort', w.abort);
            if (w.signal.aborted) {
                w.reject(sourceFailure(w.signal.reason, w.signal, true));
                continue;
            }
            s.active++;
            s.nextStart = this.now() + this.intervalMs;
            let released = false;
            w.resolve(() => { if (released)
                return; released = true; s.active--; this.drain(id); });
        }
    }
    private acquire(id: string, signal: AbortSignal): Promise<() => void> {
        if (signal.aborted)
            return Promise.reject(sourceFailure(signal.reason, signal, true));
        const s = this.state(id);
        if (s.retryAt > this.now())
            return Promise.reject(new SourceFailure('RECOVERING', undefined, s.retryAt));
        if (s.queue.length >= this.maxQueue)
            return Promise.reject(new SourceFailure('QUEUE_FULL'));
        return new Promise((resolve, reject) => {
            const w: Waiting = { signal, resolve, reject, abort: () => { const at = s.queue.indexOf(w); if (at >= 0) {
                    s.queue.splice(at, 1);
                    reject(sourceFailure(signal.reason, signal, true));
                    this.drain(id);
                } } };
            s.queue.push(w);
            signal.addEventListener('abort', w.abort, { once: true });
            this.drain(id);
        });
    }
    async run<T>(id: string, signal: AbortSignal, work: () => Promise<T>): Promise<T> {
        const release = await this.acquire(id, signal);
        const s = this.state(id);
        try {
            if (signal.aborted)
                throw sourceFailure(signal.reason, signal);
            const result = await work();
            if (s.retryAt <= this.now())
                s.failures = 0;
            return result;
        }
        catch (error) {
            const issue = sourceFailure(error, signal);
            const transient = ['RATE_LIMITED', 'BLOCKED', 'NETWORK_ERROR', 'DNS_ERROR', 'TLS_ERROR', 'TIMEOUT'].includes(issue.code) || (issue.code === 'HTTP_ERROR' && (issue.httpStatus ?? 500) >= 500);
            if (transient) {
                s.failures++;
                const base = issue.code === 'BLOCKED' || issue.code === 'TLS_ERROR' ? (this.options.blockedMs ?? 60000) : (this.options.backoffMs ?? 1000);
                s.retryAt = Math.max(s.retryAt, issue.retryAt ?? this.now() + Math.min(300000, base * 2 ** Math.min(8, s.failures - 1)));
                throw new SourceFailure(issue.code, issue.httpStatus, s.retryAt);
            }
            throw issue;
        }
        finally {
            release();
        }
    }
}
const policies = new WeakMap<typeof fetch, SourcePolicy>();
export function policyFor(fetcher: typeof fetch, live = false): SourcePolicy {
    let policy = policies.get(fetcher);
    if (!policy) {
        policy = new SourcePolicy({ intervalMs: live ? 250 : 0 });
        policies.set(fetcher, policy);
    }
    return policy;
}
