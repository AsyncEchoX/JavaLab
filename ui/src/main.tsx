import {createRoot} from 'react-dom/client'
import App from './App'
import {notebook,type Entry} from './service'
import './styles.css'
import './panels.css'
import './views/pool.css'
import './views/concurrency.css'

async function mount(){
  let entries:Record<string,Entry>={},initial={},storageError=false
  try {
    ;[entries,initial]=await Promise.all([notebook<Record<string,Entry>>(),notebook<object>('settings')])
  }catch{storageError=true}
  createRoot(document.getElementById('root')!).render(<App entries={entries} initial={initial} storageError={storageError}/>)
}
void mount()
