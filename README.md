# DWG у DXF

Сторінка, що перетворює креслення AutoCAD DWG у DXF (R12) прямо в браузері. Файли нікуди не надсилаються: у готовій збірці це ще й забороняє політика безпеки (`vite.config.ts` для сторінки, `public/_headers` для фонового потоку).

Ліцензія — GPL-3.0-or-later (`LICENSE.txt`), бо DWG читає [LibreDWG](https://github.com/mlightcad/libredwg-web) з цією ліцензією. Код Morntrace сюди не копіюють: усе, що сюди потрапило, стає відкритим.

- `npm run dev` — розробка, http://localhost:5260
- `npm run build`, `npm run preview` — готова збірка (`dist`), http://localhost:5261
- `npm test`, `npm run check` — перевірки

Код: `src/convert.ts` (файл → результат), `src/drawing.ts` (блоки, криві, написи → прості об'єкти), `src/join.ts` (дублі, з'єднання, замикання), `src/dxf.ts` (запис), `src/main.ts` (сторінка), `src/worker.ts` (фоновий потік).

Опубліковано: https://dwg.morntrace.com. Оновлення: `npm run build`, потім `npx wrangler deploy` (лише статичні файли з `dist`, без серверного коду).

DWG читає [@mlightcad/libredwg-web](https://github.com/mlightcad/libredwg-web) 0.10.1 (GPL-3.0; там же вихідний код модуля WebAssembly). Шрифти Philosopher, Mulish і Source Sans 3 — за ліцензією SIL OFL (`public/fonts-license.txt`).
