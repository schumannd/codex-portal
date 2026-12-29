import {CodexSession} from './codex.mjs';
import {ClaudeSession,isClaudeThread} from './claude.mjs';
export {chooseProvider,outageReason} from './allowance.mjs';

export const CODEX_MODEL='gpt-6.2-sol';
export const providerOf=threadId=>isClaudeThread(threadId)?'claude':'codex';
export function openEngine(provider,cwd,onEvent,options) {
  return provider==='claude'
    ?new ClaudeSession(cwd,onEvent,undefined,options)
    :new CodexSession(cwd,onEvent,process.env.CODEX_BIN||'codex',{...options,model:CODEX_MODEL});
}
