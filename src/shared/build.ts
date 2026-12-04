declare const __BUILD_ID__: string | undefined
declare const __APP_VERSION__: string | undefined

/** gerado no build (commit + horário); 'dev' fora do bundle, 'test' no vitest */
export const BUILD_ID: string = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : 'dev'

/** versão do app (package.json) gravada no build; o daemon remoto compara por ela */
export const APP_VERSION: string = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0-dev'
