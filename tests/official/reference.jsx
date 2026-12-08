import React from 'react';
import { createRoot } from 'react-dom/client';
import { Excalidraw, loadFromBlob, serializeAsJSON } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
const root = createRoot(document.getElementById('editor'));
let api;
window.inspectDocument = async (json) => {
  const initial = await loadFromBlob(new Blob([json], {type:'application/json'}), null, null);
  initial.scrollToContent = true;
  return new Promise(resolve => {
    root.render(<Excalidraw initialData={initial} langCode="ko-KR" excalidrawAPI={instance=>{api=instance;}}
      onChange={(elements,state,files)=>{
        if (api && !state.isLoading) resolve(JSON.parse(serializeAsJSON(elements,state,files,'local')));
      }}/>);
  });
};
