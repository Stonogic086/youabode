export interface CommandAliases { status: string; wake: string }

export const DEFAULT_COMMAND_ALIASES: Readonly<CommandAliases> = { status: '/状态', wake: '/强制唤醒' }
export const INVALID_COMMAND_ALIAS = '命令须以 / 开头，长度 2~16 字，且不能包含空格或与其他命令重复'

export function effectiveCommandAliases(aliases?: Partial<CommandAliases>): CommandAliases {
  return {
    status: aliases?.status || DEFAULT_COMMAND_ALIASES.status,
    wake: aliases?.wake || DEFAULT_COMMAND_ALIASES.wake,
  }
}

export function validCommandAlias(value: string): boolean {
  return value === '' || (value.startsWith('/') && value.length >= 2 && value.length <= 16
    && !/\s/u.test(value) && value !== '/new')
}

export function distinctCommandAliases(aliases: Partial<CommandAliases>): boolean {
  const { status, wake } = effectiveCommandAliases(aliases)
  return status !== wake
}
