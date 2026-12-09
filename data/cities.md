# Реєстр міст і чисельність населення

`python3 scripts/cities_build.py` збирає `web/data/cities.json` і `web/data/population.json` з CSV у `data/raw/cities/` та виводить звіт про покриття. У списку 463 міста, серед яких 461 об’єкт категорії M і 2 міста зі спеціальним статусом категорії K. Ключ регіону — перші дві цифри коду КАТОТТГ.

## Джерела

| Дані | Зафіксоване джерело | SHA-256 завантаженого файла |
| --- | --- | --- |
| Назви, ієрархія та статус | [КАТОТТГ від 7 липня 2026 року, наказ № 1321](https://mindev.gov.ua/storage/app/sites/1/uploaded-files/kodifikator-07-07.xlsx) | `5c5317759b2b90208e9b00338bc3db3c5e694272a166acf73f1543b3e18ecbea` |
| Координати | [ua-geo CSV у коміті d37d5e9](https://raw.githubusercontent.com/alexbabintsev/ua-geo/d37d5e967e3bb45255d180ea740e5a6ca90e00cc/data/out/katottg.csv) | `0952de2b19b1fed78b041cac415f296c73b663649e1325f0823082c4f7db1024` |
| Населення 2022 | [Держстат, таблиця 5, сторінки 12–47](https://stat.gov.ua/sites/default/files/2026-09/zb_chnas_22.pdf#page=12) | `33295ced92921aa5f068935ad4cf2dbdbdadf86a6f30572f75b332da5f893ebc` |
| Населення 2014 | [Держстат, таблиця 6, сторінки 36–39](https://stat.gov.ua/sites/default/files/2026-09/zb_chnas_14.pdf#page=36) | `09179f006c0f414c6d23daf04b5cb594cef0ea0b088cd35fed61195bdc91e5ca` |

Координати з ua-geo походять від [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright) і поширюються на умовах [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). [UNGEGN](https://ungegn.un.org/dashboard/cities/details?id=1190) надає координати Сімферополя, відсутні в ua-geo. Назви громад беруться з повних назв у ua-geo, зіставлених за кодом третього рівня. Для Прип’яті й Чорнобиля реєстр не визначає окремого району або громади.

Перелік колишніх назв міст спирається на [зведення Держгеокадастру](https://land.gov.ua/wp-content/uploads/2018/08/%D0%9F%D0%B5%D1%80%D0%B5%D0%B9%D0%BC%D0%B5%D0%BD%D1%83%D0%B2%D0%B0%D0%BD%D0%BD%D1%8F_%D0%BC%D1%96%D1%81%D1%82%D0%B0_%D0%92%D0%A0%D0%A3_28_08.pdf), [постанову № 1352-VIII](https://zakon.rada.gov.ua/laws/show/1352-19#Text), [постанову № 3984-IX](https://zakon.rada.gov.ua/laws/show/3984-20#Text), назви з видань Держстату та вибрані історичні назви. [Енциклопедія Сучасної України](https://esu.com.ua/article-20800), [Інститут історії України](http://www.history.org.ua/?termin=Lugansk_mst), [історична довідка Слобожанської міської ради](https://km-sov.gov.ua/index.php/about-the-council/historical-reference/slobozhanske-urban-type-settlement/1-istorychna-dovidka.html), [Ukraїner](https://www.youtube.com/watch?v=fYLpPg7DVZ4).

## Оцінки населення

| Станом на | Міста | Регіони |
| --- | ---: | ---: |
| 1 січня 2022 | 443 | 25 |
| 1 січня 2014 | 18 | 2 |
| Немає даних | 2 | 0 |

Показник — чисельність наявного населення. Посилання кожної оцінки веде на відповідну сторінку таблиці. Для Олики й Слобожанського використано оцінки тих самих населених пунктів, які в таблиці за 2022 рік ще наведені як селища. Для Прип’яті й Чорнобиля в таблиці стоять тире, тому в JSON записано `null`.

Таблиця 2014 року дає для міста Севастополя 344 853 особи і для Севастопольської міськради 385 870. Історична оцінка Інкермана опублікована у складі Севастопольської міськради. Картка міста використовує належність до Бахчисарайського району АР Крим з редакції КАТОТТГ 2026 року. За геометрією OCHA COD-AB точка Інкермана потрапляє в межі Севастополя. Решта 462 точки потрапляють у межі регіону, зазначеного в КАТОТТГ.

## Відтворення витягів

Завантажте чотири зафіксовані файли з таблиці. Команда використовує Python 3 і `pdftotext` з Poppler. Перша команда перевіряє, що інвентар кодів у КАТОТТГ збігається з ua-geo, після чого вилучає назви, ієрархію, координати та рядки з двох таблиць Держстату.

```sh
python3 scripts/cities_sources.py kodifikator-07-07.xlsx katottg.csv zb_chnas_22.pdf zb_chnas_14.pdf
python3 scripts/cities_build.py
```
