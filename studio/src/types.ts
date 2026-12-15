export interface Round {
  key: string
  mode: 'voices' | 'takes'
  paths: string[]
  requested: number
}

export interface Take {
  speed?: number
  path: string
  label: string
  text: string
  voiceId?: string
}

export interface Visual {
  path: string
  kind: 'frame' | 'background' | 'animation'
}

export interface CastMember {
  favorites?: Voice[]
  used?: Voice[]
  role: string
  voiceId?: string
  label?: string
  portrait?: string
}

export interface Line {
  favorites?: string[]
  used?: string[]
  rounds?: Round[]
  originalText?: string
  translations?: Record<string, string>
  auditions: Take[]
  id: string
  path: string | null
  kind: 'voice' | 'music' | 'sfx' | 'unknown'
  role: string
  scene: string
  visual?: Visual
  source: string
  text: string
  voiceId: string
  takes: Take[]
}

export interface Choice {
  id: string
  path: string | null
  originalSha256: string | null
  take: string
  takeSha256: string
  text: string
  voiceId?: string
}

export interface Project {
  language?: string
  sourceLanguage?: string
  languages?: string[]
  project: string
  source: 'manifest' | 'scan'
  mode: 'files' | 'packed'
  cast: CastMember[]
  lines: Line[]
  choices: Choice[]
  audioRevision: string
  revision: string
}
export type AccountStatus =
  | { state: 'missing' | 'signedOut' | 'unsupported' | 'error' | 'invalidLogin' }
  | { state: 'workspace'; origin: string; workspaces: { id: string; name: string }[] }
  | { state: 'ready'; origin: string; workspace: string }
export interface LoginState {
  promptLogin: true
  origin: null
  connection: number
}
export interface StudioState extends Project {
  promptLogin?: boolean
  connection?: number
  origin: string | null
  workspace?: string
  workspaceName?: string
  designSupported?: boolean
  playtest?: boolean
  demo?: boolean
}
export interface Voice {
  // A source is assigned only by a connected catalog or a completed design.
  source?: 'builtin' | 'workspace'
  id: string
  label: string
}
export interface DesignStatus {
  draftId: string
  state: 'draft' | 'cloning' | 'ready' | 'failed' | 'deleted'
  voiceId?: string | null
}
export interface Handoff {
  id: string
  action: 'playtest' | 'apply-preview'
  revision: string
  message: string
}
