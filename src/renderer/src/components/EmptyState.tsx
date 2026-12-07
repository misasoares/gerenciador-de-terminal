import { addProjectFlow } from '../flows'
import { keyLabel, keyRangeLabel } from '../shortcuts'

const shortcuts = (): [string, string][] => [
  [keyLabel('new-session'), 'nova sessão'],
  [`${keyLabel('split-right')} / ${keyLabel('split-down')}`, 'dividir'],
  [keyLabel('hide-pane'), 'esconder'],
  [keyRangeLabel('tab-1', '1…9'), 'abas'],
  [keyRangeLabel('focus-left', '←→'), 'foco'],
  [keyLabel('toggle-sidebar'), 'sidebar'],
  [keyLabel('next-attention'), 'próxima que precisa de mim'],
  [keyLabel('palette'), 'buscar'],
  [keyLabel('preferences'), 'preferências'],
]

/** 2m: CTA + arrastar pasta + atalhos */
export function EmptyState({ hasProjects }: { hasProjects: boolean }) {
  return (
    <div className="empty-state">
      {hasProjects ? (
        <p>
          Nenhum painel nesta aba. {keyLabel('new-session')} abre uma nova sessão; {keyLabel('split-right')} abre um terminal.
        </p>
      ) : (
        <>
          <p className="empty-title">Nenhum projeto adicionado</p>
          <button className="primary" onClick={() => void addProjectFlow()}>
            + Adicionar projeto
          </button>
          <p className="sb-dim">ou arraste uma pasta com git aqui</p>
        </>
      )}
      <div className="shortcuts">
        {shortcuts()
          .filter(([k]) => k && k !== ' / ')
          .map(([k, v]) => (
            <span key={v}>
              <kbd>{k}</kbd> {v}
            </span>
          ))}
      </div>
    </div>
  )
}
