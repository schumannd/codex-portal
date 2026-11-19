import {mkdirSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';

export const regularThreadVersion = 5;
export const isolatedWorkspace = '/workspace';

export function regularWorkspace(data, session) {
  return join(data, 'regular-workspaces', session);
}

export function regularChatOptions(data, session) {
  const privateHome = join(data, 'regular-codex', session);
  mkdirSync(privateHome, {recursive: true, mode: 0o700});
  return {
    sandbox: 'read-only',
    cwd: isolatedWorkspace,
    config: {
      'features.shell_tool': false,
      'features.unified_exec': false,
      'features.apps': false,
      cli_auth_credentials_store: 'file',
      web_search: 'disabled'
    },
    developerInstructions: 'Respond conversationally using the supplied conversation context.',
    launch(command, cwd) {
      const auth = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'auth.json');
      return {
        command: '/usr/bin/bwrap',
        args: [
          '--unshare-user', '--unshare-pid', '--unshare-ipc', '--die-with-parent', '--new-session',
          '--ro-bind', '/usr', '/usr',
          ...['/bin', '/lib', '/lib64'].flatMap(path => ['--ro-bind-try', path, path]),
          ...['resolv.conf', 'hosts', 'nsswitch.conf', 'ssl/certs'].flatMap(name =>
            ['--ro-bind-try', '/etc/' + name, '/etc/' + name]),
          '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp',
          '--bind', privateHome, '/chat-home',
          '--ro-bind', auth, '/chat-home/auth.json',
          '--ro-bind', cwd, isolatedWorkspace,
          '--clearenv', '--setenv', 'HOME', '/chat-home',
          '--setenv', 'CODEX_HOME', '/chat-home',
          '--setenv', 'PATH', '/usr/local/bin:/usr/bin:/bin',
          '--chdir', isolatedWorkspace, '--', command, 'app-server'
        ]
      };
    }
  };
}
