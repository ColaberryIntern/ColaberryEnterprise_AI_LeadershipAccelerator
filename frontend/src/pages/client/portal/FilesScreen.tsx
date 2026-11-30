import React, { useCallback, useEffect, useState } from 'react';
import { muted } from '../../portal/company/companyUi';
import { getClientFiles, type ClientFilesScreen, type PortalRole } from '../../../services/clientPortalApi';
import { RequestsCard, FileListCard, UploadButton } from './filesCards';

/**
 * EP1.5 Files and requests: a secure place for what used to go back and forth as email attachments
 * (pay applications, job lists). A viewer can read and download; contributors and admins can upload.
 */
export default function FilesScreen({ role }: { role?: PortalRole }): React.ReactElement {
  const [data, setData] = useState<ClientFilesScreen | null>(null);
  const [failed, setFailed] = useState(false);
  const canUpload = role === 'admin' || role === 'contributor';
  const load = useCallback(() => {
    getClientFiles().then(setData).catch(() => setFailed(true));
  }, []);
  useEffect(() => { load(); }, [load]);

  if (failed) return <p role="alert" style={muted} data-testid="files-error">We could not load your files just now. Please refresh in a minute.</p>;
  if (!data) return <p style={muted} aria-busy="true">Loading...</p>;
  return (
    <div data-testid="client-files" style={{ display: 'grid', gap: 'var(--space-5)' }}>
      <RequestsCard requests={data.requests} canUpload={canUpload} reload={load} />
      <FileListCard title="Files from Colaberry" files={data.shared} empty="Nothing shared with you yet." testid="card-shared" />
      <FileListCard title="Your other files" files={data.uploads} empty="You have not uploaded anything else." testid="card-uploads">
        {canUpload ? <UploadButton label="Upload a file" onDone={load} /> : null}
      </FileListCard>
      <p style={muted}>PDF, Word, PowerPoint, Excel, CSV, text, PNG or JPEG, up to 25 MB each. Only your company and your Colaberry team can open these files.</p>
    </div>
  );
}
