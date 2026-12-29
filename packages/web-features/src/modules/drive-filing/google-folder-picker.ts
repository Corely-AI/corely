type DocsView = {
  setIncludeFolders(value: boolean): DocsView;
  setSelectFolderEnabled(value: boolean): DocsView;
  setEnableDrives(value: boolean): DocsView;
  setMimeTypes(value: string): DocsView;
};
type PickerResult = { action: string; docs?: Array<{ id?: string }> };
type PickerBuilder = {
  addView(view: DocsView): PickerBuilder;
  setAppId(id: string): PickerBuilder;
  setDeveloperKey(key: string): PickerBuilder;
  setOAuthToken(token: string): PickerBuilder;
  setOrigin(origin: string): PickerBuilder;
  setCallback(callback: (data: PickerResult) => void): PickerBuilder;
  build(): { setVisible(value: boolean): void };
};
type PickerApi = {
  DocsView: new (view: string) => DocsView;
  PickerBuilder: new () => PickerBuilder;
  ViewId: { FOLDERS: string };
  Action: { PICKED: string; CANCEL: string };
};
type GoogleWindow = Window & {
  gapi?: {
    load(
      library: string,
      options: { callback: () => void; onerror: () => void; timeout: number; ontimeout: () => void }
    ): void;
  };
  google?: { picker?: PickerApi };
};

let pickerLoading: Promise<PickerApi> | undefined;
function loadPicker() {
  pickerLoading ??= new Promise<PickerApi>((resolve, reject) => {
    const googleWindow = window as GoogleWindow;
    const failure = () => reject(new Error("Google Picker did not load"));
    const loadLibrary = () => {
      if (!googleWindow.gapi) {
        failure();
        return;
      }
      googleWindow.gapi.load("picker", {
        callback: () =>
          googleWindow.google?.picker ? resolve(googleWindow.google.picker) : failure(),
        onerror: failure,
        timeout: 8000,
        ontimeout: failure,
      });
    };
    if (googleWindow.gapi) {
      loadLibrary();
    } else {
      const script = document.createElement("script");
      script.src = "https://apis.google.com/js/api.js";
      script.async = true;
      script.onload = loadLibrary;
      script.onerror = failure;
      document.head.append(script);
    }
  }).catch((failure) => {
    pickerLoading = undefined;
    throw failure;
  });
  return pickerLoading;
}

export async function selectGoogleFolder(grant: {
  accessToken: string;
  apiKey: string;
  appId: string;
}) {
  const google = await loadPicker();
  const folders = (shared: boolean) =>
    new google.DocsView(google.ViewId.FOLDERS)
      .setIncludeFolders(true)
      .setSelectFolderEnabled(true)
      .setMimeTypes("application/vnd.google-apps.folder")
      .setEnableDrives(shared);
  return new Promise<string | null>((resolve) => {
    new google.PickerBuilder()
      .setAppId(grant.appId)
      .setDeveloperKey(grant.apiKey)
      .setOAuthToken(grant.accessToken)
      .setOrigin(window.location.origin)
      .addView(folders(false))
      .addView(folders(true))
      .setCallback((result) => {
        if (result.action === google.Action.PICKED) {
          resolve(result.docs?.[0]?.id ?? null);
        } else if (result.action === google.Action.CANCEL) {
          resolve(null);
        }
      })
      .build()
      .setVisible(true);
  });
}
