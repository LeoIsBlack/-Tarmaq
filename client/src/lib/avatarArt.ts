/** Иллюстрации рисуются локально, без сети. Для сервера это обычные фото профиля. */
const portraits = [
  ['cat', 'Кот', 42], ['girl', 'Девушка', 168], ['panda', 'Панда', 202], ['boy', 'Парень', 262],
  ['fox', 'Лисёнок', 174], ['bob', 'Каре', 328], ['penguin', 'Пингвин', 218], ['glasses', 'Очки', 32]
] as const;

const holiday = [
  ['santa', 'Дед Мороз', 211], ['snow', 'Снеговик', 168], ['deer', 'Оленёнок', 354], ['penguin', 'Пингвин в шапке', 248],
  ['cat', 'Новогодний кот', 184], ['girl', 'Снегурочка', 222], ['fox', 'Лисёнок в шапке', 270], ['boy', 'Зимняя прогулка', 164]
] as const;

type Character = (typeof portraits | typeof holiday)[number][0];
type AvatarArt = { name: string; src: string };
const gallery: AvatarArt[] = [];

function preparePair() {
  const i = gallery.length / 2;
  const [face, name, hue] = portraits[i];
  const [winterFace, winterName, winterHue] = holiday[i];
  gallery.push(
    { name, src: renderAvatar(face, hue, false) },
    { name: winterName, src: renderAvatar(winterFace, winterHue, true) }
  );
}

// После входа в профиль готовим иллюстрации порциями между кадрами.
// Если панель открыли раньше, дорисуем только оставшиеся пары.
export function prepareAvatars() {
  let frame = 0;
  const next = () => {
    if (gallery.length >= portraits.length * 2) return;
    preparePair();
    frame = requestAnimationFrame(next);
  };
  frame = requestAnimationFrame(next);
  return () => cancelAnimationFrame(frame);
}

export function avatarCollection() {
  while (gallery.length < portraits.length * 2) preparePair();
  return gallery;
}

function renderAvatar(face: Character, hue: number, winter: boolean) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 320;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(3.2, 3.2);
  ctx.lineJoin = ctx.lineCap = 'round';
  const ink = 'midnightblue', hair = 'hsl(243 32% 20%)', cream = 'floralwhite';
  const orange = 'hsl(23 96% 57%)', red = 'hsl(353 86% 53%)', blue = 'royalblue';
  const path = (fill: string, d: string) => {
    ctx.fillStyle = fill;
    ctx.fill(new Path2D(d));
  };
  const stroke = (color: string, d: string, width = 2) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke(new Path2D(d));
  };
  const oval = (fill: string, x: number, y: number, rx: number, ry = rx, angle = 0) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, angle, 0, 2 * Math.PI);
    ctx.fill();
  };
  const pair = (draw: () => void) => {
    draw();
    ctx.save();
    ctx.translate(100, 0);
    ctx.scale(-1, 1);
    draw();
    ctx.restore();
  };
  const background = ctx.createLinearGradient(20, 0, 80, 100);
  background.addColorStop(0, `hsl(${hue} 85% ${winter ? 66 : 84}%)`);
  background.addColorStop(1, `hsl(${hue} 75% ${winter ? 36 : 61}%)`);
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, 100, 100);
  if (winter) {
    for (const [x, y, r] of [[13, 34, 2], [26, 13, 1], [8, 61, 1.5], [20, 77, 2],
      [72, 9, 1.5], [87, 31, 1], [92, 56, 2], [80, 74, 1.5]]) oval('white', x, y, r);
    path('white', 'M15 48Q20 48 20 42Q20 48 25 48Q20 48 20 54Q20 48 15 48M77 20Q82 20 82 14Q82 20 87 20Q82 20 82 26Q82 20 77 20');
  }

  const eye = (x: number, y: number) => {
    oval(hair, x, y, 2.9, 3.7);
    oval('white', x - 0.8, y - 1.2, 1);
  };
  const girl = face === 'girl' || face === 'bob';
  const person = girl || face === 'boy' || face === 'glasses' || face === 'santa';
  const coat = face === 'girl' || face === 'glasses' ? blue : face === 'bob' ? 'darkorchid' : red;
  const fur = face === 'penguin' ? ink : face === 'cat' ? 'sandybrown' : face === 'fox' ? orange
    : face === 'deer' ? 'peru' : cream;
  const skin = face === 'boy' || face === 'bob' ? 'hsl(24 73% 69%)' : 'peachpuff';
  const locks = face === 'bob' ? 'maroon' : face === 'girl' && winter ? 'goldenrod' : hair;
  if (girl) {
    oval(locks, 50, 51, 33, 36);
    path(locks, 'M17 48L13 81Q50 95 87 81L83 48Z');
  }
  oval(person ? coat : fur, 50, 105, 37, 31);
  if (person) {
    oval(skin, 50, 73, 9, 10);
    pair(() => oval(skin, 25, 55, 6, 7));
    oval(skin, 50, 49, 26, 29);
    if (!winter) {
      if (girl) {
        path(locks, face === 'bob'
          ? 'M21 50Q18 15 50 15T78 52L69 40H47L44 33L42 40H29Z'
          : 'M22 54Q12 17 45 15Q83 10 78 54Q63 47 59 31Q48 45 22 54');
        pair(() => oval('gold', 24, 62, 2.5));
      } else {
        path(locks, 'M23 52Q11 33 25 23Q20 20 21 15Q32 20 42 14Q63 4 71 22Q86 24 77 52L70 35Q52 41 31 34Z');
      }
    }
    if (face === 'santa') {
      path(cream, 'M22 49Q30 68 50 64Q70 68 78 49Q92 88 50 94Q8 88 22 49');
      pair(() => {
        stroke('white', 'M31 45Q37 41 42 44', 4);
        oval('white', 40, 64, 12, 6, -0.22);
      });
      oval('salmon', 50, 58, 6, 5);
    } else {
      pair(() => stroke(locks, 'M32 45Q37 42 42 44'));
      stroke('sienna', 'M44 64Q50 70 56 64', 2.4);
    }
    pair(() => {
      eye(38, 52);
      oval('salmon', 32, 59, 4, 2);
    });
    if (face === 'glasses') {
      pair(() => stroke(hair, 'M28 52a10 9 0 1 0 20 0a10 9 0 1 0 -20 0', 2.6));
      stroke(hair, 'M48 51Q50 49 52 51', 2.6);
    }
  } else {
    if (face === 'cat' || face === 'fox') {
      pair(() => {
        path(fur, 'M19 49Q10 6 21 15L45 31Z');
        path('salmon', 'M22 39L20 22L35 32Z');
      });
    }
    if (face === 'deer') {
      pair(() => {
        stroke('saddlebrown', 'M37 36Q21 27 32 12M26 24L18 20', 5);
        oval(fur, 20, 40, 12, 7, 0.55);
        oval('peachpuff', 20, 40, 7, 3.5, 0.55);
      });
    }
    if (face === 'panda') pair(() => oval(hair, 24, 28, 12));
    oval(fur, 50, 52, face === 'penguin' ? 32 : 34, 31);
    if (face === 'penguin') {
      pair(() => oval(cream, 39, 58, 16, 23));
      oval(cream, 50, 82, 23, 20);
    }
    if (face === 'fox') path(cream, 'M15 50Q37 44 50 60Q63 44 85 50Q82 80 50 84Q18 80 15 50');
    if (face === 'cat') {
      stroke('chocolate', 'M50 24V33M41 26L43 31M59 26L57 31', 3);
      pair(() => stroke('sienna', 'M26 59L12 57M26 64L13 67', 1.7));
    }
    if (face === 'panda') pair(() => oval(hair, 36, 51, 9, 11, 0.55));
    pair(() => {
      if (face === 'panda') oval('white', 37, 50, 4);
      eye(37, 51);
      oval('lightcoral', 28, 60, 4.5, 2.6);
    });
    if (face === 'snow') {
      path(orange, 'M46 54Q40 59 46 63L66 59Z');
      for (const x of [40, 45, 50, 55, 60]) oval(hair, x, 69 - (x - 50) ** 2 / 30, 1.5);
    } else if (face === 'penguin') {
      path(orange, 'M42 60Q50 52 58 60L50 66Z');
    } else {
      oval(cream, 50, 65, 15, 10);
      stroke(hair, 'M42 65Q46 70 50 64Q54 70 58 65M50 64V60');
      oval(face === 'deer' ? red : hair, 50, 59, face === 'deer' ? 7 : 4, face === 'deer' ? 6 : 3);
    }
  }
  if (winter) {
    if (face !== 'santa') {
      stroke(coat, 'M31 82Q50 89 69 82M62 85L66 100', 11);
      stroke('gold', 'M35 78L33 87M46 80L45 90M57 80L58 90', 3);
    }
    if (face !== 'deer') {
      const hat = face === 'girl' ? blue : face === 'boy' ? 'darkslateblue' : red;
      path(hat, 'M22 35Q27 1 63 11Q76 13 84 28L68 24L78 37Z');
      oval('white', 83, 28, 7);
      stroke('white', 'M22 36Q49 28 78 36', 10);
    }
  }
  return canvas.toDataURL('image/jpeg', 0.93);
}
