// A photo from a phone is often several megabytes. It is made smaller on the phone before it is sent, so that it goes
// through on a slow connection; the words on a card or a letter stay readable (PORT-091).
const LONGEST = 2400; const SMALL_ENOUGH = 1_200_000;

export async function smallerPhoto(file: File): Promise<File> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size <= SMALL_ENOUGH) return file;
  try {
    const picture = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, LONGEST / Math.max(picture.width, picture.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(picture.width * scale); canvas.height = Math.round(picture.height * scale);
    canvas.getContext('2d')!.drawImage(picture, 0, 0, canvas.width, canvas.height);
    picture.close();
    const small = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.85));
    // A picture this device cannot shrink is sent as it is.
    return small && small.size < file.size ? new File([small], file.name.replace(/\.(png|webp|jpe?g)$/i, '') + '.jpg', { type: 'image/jpeg' }) : file;
  } catch { return file; }
}
