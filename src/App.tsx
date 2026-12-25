import { ArchiveTab } from './components/ArchiveTab';
import { CategoriesTab } from './components/CategoriesTab';
import { ChannelsTab } from './components/ChannelsTab';
import { Header } from './components/Header';
import { ImportTab } from './components/ImportTab';
import { Modals } from './components/Modals';
import { MultiSelectBar } from './components/MultiSelectBar';
import { PlaylistsTab } from './components/PlaylistsTab';
import { PreviewTab } from './components/PreviewTab';
import { QueueTab } from './components/QueueTab';
import { SearchResultsView } from './components/SearchResultsView';
import { SettingsTab } from './components/SettingsTab';
import { Sidebar } from './components/Sidebar';
import { LibraryProvider, useLibrary } from './state/useLibraryStore';

const ToastBanner: React.FC = () => {
  const { toastMsg, undo, dismissToast } = useLibrary();
  if (!toastMsg) return null;
  return (
    <div className="ym-toast" role="status" aria-live="polite">
      <span>{toastMsg.text}</span>
      {toastMsg.hasUndo && (
        <button
          type="button"
          onClick={() => {
            undo();
            dismissToast();
          }}
        >
          برگرداندن
        </button>
      )}
    </div>
  );
};

const MainShell: React.FC = () => {
  const { activeTab, globalSearchViewQuery } = useLibrary();
  return (
    <>
      <Sidebar />
      <Header />
      <main className="container">
        {globalSearchViewQuery !== null ? (
          <SearchResultsView />
        ) : (
          <>
            {activeTab === 'import' && <ImportTab />}
            {activeTab === 'preview' && <PreviewTab />}
            {activeTab === 'archive' && <ArchiveTab />}
            {activeTab === 'playlists' && <PlaylistsTab />}
            {activeTab === 'channels' && <ChannelsTab />}
            {activeTab === 'categories' && <CategoriesTab />}
            {activeTab === 'queue' && <QueueTab />}
            {activeTab === 'settings' && <SettingsTab />}
          </>
        )}
      </main>
      <MultiSelectBar />
      <Modals />
      <ToastBanner />
    </>
  );
};

export function App() {
  return (
    <LibraryProvider>
      <MainShell />
    </LibraryProvider>
  );
}

export default App;
