/** Сжать выбранное фото до 800px JPEG Data URL прямо в браузере (так фото товаров весят ~100 КБ) */
export async function compressImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const maxDim = 800;
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        if (width >= height) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Не удалось обработать снимок. Выберите другое изображение в формате JPG или PNG'));
        return;
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL('image/jpeg', 0.84));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Этот файл не открывается как картинка. Выберите фото в формате JPG, PNG или WebP'));
    };
    img.src = url;
  });
}

/** Квадратный кадр. Положение задаётся вдоль длинной стороны снимка. */
export function drawAvatar(canvas: HTMLCanvasElement, img: HTMLImageElement, position: number) {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Не удалось обработать фото');
  const { naturalWidth: w, naturalHeight: h } = img;
  const side = Math.min(w, h);
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, (w - side) * position, (h - side) * position, side, side, 0, 0, canvas.width, canvas.height);
}
