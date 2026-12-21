// The only bridge between the pages and the main process.
// No token ever crosses it towards the page (only towards main, on setup).
const { contextBridge, ipcRenderer } = require('electron');

const on = (channel) => (fn) => ipcRenderer.on(channel, (_e, v) => fn(v));

contextBridge.exposeInMainWorld('api', {
  settings: () => ipcRenderer.invoke('settings'),
  setTab: (tab) => ipcRenderer.send('set-tab', tab),
  setContext: (context) => ipcRenderer.send('set-context', context),
  refresh: () => ipcRenderer.send('refresh'),
  menu: () => ipcRenderer.send('menu'),
  toDesktop: () => ipcRenderer.send('to-desktop'),
  setLook: (look) => ipcRenderer.send('set-look', look),
  onOpenLook: on('open-look'),
  onOpenHotkey: on('open-hotkey'),
  editHotkey: (editing) => ipcRenderer.send('hotkey-edit', editing),
  setHotkey: (accel) => ipcRenderer.invoke('set-hotkey', accel),
  openPage: (url) => ipcRenderer.send('open-page', url),
  openNewTask: (context) => ipcRenderer.send('open-new-task', context),
  newTaskInfo: () => ipcRenderer.invoke('new-task-info'),
  openEditTask: (id) => ipcRenderer.send('open-edit-task', id),
  openTaskInNotion: () => ipcRenderer.send('open-task-in-notion'),
  saveTask: (task) => ipcRenderer.invoke('save-task', task),
  onTaskAdded: on('task-added'),
  completeTask: (id) => ipcRenderer.invoke('complete-task', id),
  undoTask: (id, status) => ipcRenderer.invoke('undo-task', id, status),
  saveToken: (token) => ipcRenderer.invoke('save-token', token),
  onData: on('data'),
  onError: on('error'),
  onLoading: on('loading'),
  onSettings: on('settings'),
  onBackdrop: on('backdrop'),
});
