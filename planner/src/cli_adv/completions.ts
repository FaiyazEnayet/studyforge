/**
 * Shell completion script generator for bash, zsh, and fish from a typed
 * CLI command specification.
 */

export interface CliCompletionFlag {
  readonly long: string;
  readonly short?: string;
  readonly description: string;
  readonly values?: readonly string[];
}

export interface CliCompletionCommand {
  readonly name: string;
  readonly description: string;
  readonly flags: readonly CliCompletionFlag[];
}

export interface CliCompletionSpec {
  readonly program: string;
  readonly commands: readonly CliCompletionCommand[];
}

/**
 * Generate a Bash completion script.
 */
export function generateBashCompletion(spec: CliCompletionSpec): string {
  const cmdList = spec.commands.map((c) => c.name).join(" ");
  const caseArms = spec.commands
    .map((c) => {
      const opts = c.flags
        .flatMap((f) => (f.short ? [f.long, f.short] : [f.long]))
        .join(" ");
      return `    ${c.name})\n      COMPREPLY=( $(compgen -W "${opts}" -- "$cur") )\n      return 0\n      ;;`;
    })
    .join("\n");

  return [
    `# Bash completion for ${spec.program}`,
    `_${spec.program}_completions() {`,
    `  local cur prev cmd`,
    `  COMPREPLY=()`,
    `  cur="\${COMP_WORDS[COMP_CWORD]}"`,
    `  cmd="\${COMP_WORDS[1]}"`,
    `  if [[ $COMP_CWORD -eq 1 ]]; then`,
    `    COMPREPLY=( $(compgen -W "${cmdList}" -- "$cur") )`,
    `    return 0`,
    `  fi`,
    `  case "$cmd" in`,
    caseArms,
    `  esac`,
    `}`,
    `complete -F _${spec.program}_completions ${spec.program}`,
  ].join("\n");
}

/**
 * Generate a Zsh completion script.
 */
export function generateZshCompletion(spec: CliCompletionSpec): string {
  const subcmds = spec.commands
    .map((c) => `    '${c.name}:${c.description.replace(/'/g, "")}'`)
    .join("\n");
  const arms = spec.commands
    .map((c) => {
      const args = c.flags
        .map((f) => `          '${f.long}[${f.description.replace(/['\[\]]/g, "")}]'`)
        .join("\n");
      return `        ${c.name})\n          _arguments \\\n${args || "            '*::args:'"}\n          ;;`;
    })
    .join("\n");

  return [
    `#compdef ${spec.program}`,
    `_${spec.program}() {`,
    `  local -a commands`,
    `  commands=(`,
    subcmds,
    `  )`,
    `  _arguments -C '1:command:->cmd' '*::arg:->args'`,
    `  case $state in`,
    `    cmd)`,
    `      _describe 'command' commands`,
    `      ;;`,
    `    args)`,
    `      case $words[1] in`,
    arms,
    `      esac`,
    `      ;;`,
    `  esac`,
    `}`,
    `_${spec.program} "$@"`,
  ].join("\n");
}

/**
 * Generate a Fish completion script.
 */
export function generateFishCompletion(spec: CliCompletionSpec): string {
  const lines: string[] = [`# Fish completion for ${spec.program}`];
  for (const c of spec.commands) {
    lines.push(
      `complete -c ${spec.program} -f -n "__fish_use_subcommand" -a "${c.name}" -d "${c.description.replace(/"/g, "")}"`,
    );
    for (const f of c.flags) {
      const longName = f.long.replace(/^--/, "");
      const shortOpt = f.short ? ` -s ${f.short.replace(/^-/, "")}` : "";
      lines.push(
        `complete -c ${spec.program} -f -n "__fish_seen_subcommand_from ${c.name}" -l ${longName}${shortOpt} -d "${f.description.replace(/"/g, "")}"`,
      );
    }
  }
  return lines.join("\n");
}
