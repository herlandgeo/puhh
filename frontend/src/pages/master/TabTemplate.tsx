/**
 * Template Laporan - kerangka sub-tab (berkas, style, konfigurasi, email).
 */
import { useState } from 'react'
import { FileText, Upload, Settings, File, Wand2 } from 'lucide-react'
import { TabTemplateFiles } from './TemplateFiles'
import { TabTemplateStyle } from './TemplateStyle'
import { TabTemplateConfig } from './TemplateConfig'
import { TabEmailConfig } from './EmailConfig'
import { TabEmailTemplate } from './EmailTemplate'

const SUB_TABS = [
  { id:'files',   label:'Berkas Template',       icon:File },
  { id:'style',   label:'Editor Style',        icon:Wand2 },
  { id:'config',  label:'Konfigurasi Laporan', icon:Settings },
  { id:'email',   label:'Konfigurasi Email',   icon:Upload },
  { id:'emailtpl',label:'Template Email',      icon:FileText },
]
export function TabTemplate() {
  const [subTab, setSubTab] = useState('files')
  return (
    <div className="space-y-4">
      <div className="flex gap-2 flex-wrap p-1 rounded-lg" style={{ background:'var(--c-surface2)' }}>
        {SUB_TABS.map(t => (
          <button key={t.id} onClick={() => setSubTab(t.id)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium transition-colors"
            style={{
              background: subTab===t.id ? 'var(--c-accent)' : 'transparent',
              color: subTab===t.id ? '#fff' : 'var(--c-text2)',
            }}>
            <t.icon size={12}/> {t.label}
          </button>
        ))}
      </div>
      {subTab === 'files'    && <TabTemplateFiles />}
      {subTab === 'style'    && <TabTemplateStyle />}
      {subTab === 'config'   && <TabTemplateConfig />}
      {subTab === 'email'    && <TabEmailConfig />}
      {subTab === 'emailtpl' && <TabEmailTemplate />}
    </div>
  )
}
