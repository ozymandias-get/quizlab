export const GOOGLE_AI_WEB_SESSION_PARTITION = 'persist:gemini_web_profile'

/**
 * The site id of the Google group.
 *
 * The Google apps are one site: they share a partition, a cookie set and a
 * settings row. The id belongs here, so the target list and the state file
 * cannot drift apart.
 */
export const GOOGLE_AI_WEB_SITE_ID = 'google'

type GoogleWebSessionAppId = 'gemini' | 'aistudio' | 'gdrive' | 'notebooklm'

interface GoogleWebSessionAppDefinition {
  id: GoogleWebSessionAppId
  name: string
  url: string
  hostname: string
  icon: string
  color: string
}

export const GOOGLE_WEB_SESSION_APPS: GoogleWebSessionAppDefinition[] = [
  {
    id: 'gemini',
    name: 'Gemini',
    url: 'https://gemini.google.com/app',
    hostname: 'gemini.google.com',
    icon: 'gemini',
    color: '#f9ab00'
  },
  {
    id: 'aistudio',
    name: 'AI Studio',
    url: 'https://aistudio.google.com/welcome',
    hostname: 'aistudio.google.com',
    icon: 'aistudio',
    color: '#4285f4'
  },
  {
    id: 'gdrive',
    name: 'Google Drive',
    url: 'https://drive.google.com/drive/my-drive',
    hostname: 'drive.google.com',
    icon: 'gdrive',
    color: '#1a73e8'
  },
  {
    id: 'notebooklm',
    name: 'NotebookLM',
    url: 'https://notebook.google.com',
    hostname: 'notebook.google.com',
    icon: 'notebooklm',
    color: '#4285f4'
  }
]

export const GOOGLE_DRIVE_WEB_APP =
  GOOGLE_WEB_SESSION_APPS.find((app) => app.id === 'gdrive') || GOOGLE_WEB_SESSION_APPS[0]
