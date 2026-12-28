export const VIDEO_EXTENSIONS: readonly string[] = ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v', 'mpg', 'mpeg', 'm2v']
export const SOUND_EXTENSIONS: readonly string[] = ['wav', 'mp3', 'flac', 'aac', 'm4a', 'ogg', 'opus']
export const PHOTO_EXTENSIONS: readonly string[] = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'heic', 'heif']
export const MEDIA_EXTENSIONS: readonly string[] = [...VIDEO_EXTENSIONS, ...SOUND_EXTENSIONS, ...PHOTO_EXTENSIONS]
