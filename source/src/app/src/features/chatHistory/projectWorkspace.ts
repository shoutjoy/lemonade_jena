import { useSyncExternalStore } from 'react';
import { validateFiles, isDocumentFile, serializeGeneratedFile, type GeneratedFile } from './generatedFiles';

export interface Project { id: string; path: string }
export interface ProjectEdit extends GeneratedFile { expectedContent?: string | null }
export interface ProjectDirectoryEntry { name: string; path: string; kind: 'file' | 'directory' | 'link' | 'other'; blockedReason?: string | null }
export interface ProjectDirectoryPage { entries: ProjectDirectoryEntry[]; total: number; nextOffset: number | null }
let selected: Project | null = null;
let selectionVersion = 0;
let restoreAttempt: Promise<Project | null> | null = null;
let activeFile: { projectId: string; name: string } | null = null;
const listeners = new Set<() => void>();
export const PROJECT_FILES_CHANGED = 'lemonade:project-files-changed';

export function setProject(project: Project | null) {
  selectionVersion++;
  selected = project;
  listeners.forEach(listener => listener());
}

export function setActiveProjectFile(projectId: string | null, name = '') { activeFile = projectId ? { projectId, name } : null; }
export function activeProjectFile(project: Project): string | null { return activeFile?.projectId === project.id ? activeFile.name : null; }

export function restoreRememberedProject(): Promise<Project | null> {
  if (!window.__TAURI_INTERNALS__) return Promise.resolve(null);
  if (selected) return Promise.resolve(selected);
  if (!restoreAttempt) {
    const version = selectionVersion;
    restoreAttempt = command<Project | null>('restore_project').then(project => {
      if (project && version === selectionVersion && !selected) setProject(project);
      return selected;
    });
  }
  return restoreAttempt.then(() => selected);
}

export async function disconnectProject() {
  await command<void>('forget_project');
  setProject(null);
  activeFile = null;
}

export function useProject() {
  return useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => selected);
}

async function command<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  if (!window.__TAURI_INTERNALS__) throw new Error('폴더 작업은 Lemonade 데스크톱 앱에서 사용할 수 있습니다.');
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(name, args);
}

export const selectProject = () => command<Project | null>('select_project');
export const createProjectFolder = (project: Project, name: string) => command<Project>('create_project_folder', { id: project.id, name });
export const listProjectFiles = (project: Project) => command<{ files: string[]; directories?: string[]; truncated: boolean }>('list_project_files', { id: project.id });
export const listProjectDirectory = (project: Project, name = '', offset = 0) => command<ProjectDirectoryPage>('list_project_directory', { id: project.id, name, offset });
export async function createProjectDirectory(project: Project, name: string) {
  await command<void>('create_project_directory', { id: project.id, name: validateFiles([{ name, content: '' }])[0].name });
  window.dispatchEvent(new Event(PROJECT_FILES_CHANGED));
}
export const readProjectFile = (project: Project, name: string) => command<string>('read_project_file', { id: project.id, name: validateFiles([{ name, content: '' }])[0].name });

export async function writeProjectFiles(project: Project, input: ProjectEdit[]) {
  const files = await Promise.all(validateFiles(input).map(async (file, index) => ({ ...file, expectedContent: input[index].expectedContent ?? null, ...(isDocumentFile(file.name) ? { bytes: Array.from(await serializeGeneratedFile(file)) } : {}) })));
  if (files.some(file => isDocumentFile(file.name) && file.expectedContent !== null)) throw new Error('바이너리 문서는 새 파일 이름으로 저장하세요. 기존 문서 덮어쓰기는 지원하지 않습니다.');
  if (files.some(file => file.expectedContent !== null && typeof file.expectedContent !== 'string')) throw new Error('기존 파일 내용이 올바르지 않습니다.');
  await command<void>('write_project_files', { id: project.id, files });
  window.dispatchEvent(new Event(PROJECT_FILES_CHANGED));
}

export async function saveFilesToProject(files: GeneratedFile[]): Promise<string> {
  const validated = validateFiles(files);
  const project = selected || await selectProject();
  if (!project) return '폴더 선택을 취소했습니다.';
  setProject(project);
  const listing = await listProjectFiles(project);
  const edits: ProjectEdit[] = [];
  for (const file of validated) {
    // A missing entry in a truncated listing still cannot overwrite an existing file: the host requires its original content.
    const existing = listing.files.find(name => name.toLowerCase() === file.name.toLowerCase());
    if (existing && isDocumentFile(file.name)) throw new Error(`${file.name}: 문서는 새 파일 이름으로 저장하세요.`);
    edits.push(existing ? { ...file, name: existing, expectedContent: await readProjectFile(project, existing) } : file);
  }
  const overwritten = edits.filter(file => file.expectedContent != null).map(file => file.name);
  if (overwritten.length && !window.confirm(`다음 파일을 수정할까요?\n${overwritten.join('\n')}`)) return '저장을 취소했습니다.';
  await writeProjectFiles(project, edits);
  return `${project.path}에 ${files.length}개 파일을 저장했습니다.`;
}
