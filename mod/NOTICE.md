# Сторонний код

preload.js содержит слой совместимости плагинов, собранный из исходников BetterDiscord 1.14.6
(https://github.com/BetterDiscord/BetterDiscord, коммит 6c74a44ea86c04db06562c158943b1e985112bf3).
Лицензия Apache License 2.0, полный текст в compat/LICENSE-BetterDiscord.

Изменения CrystalDiscord: доступ к файлам ограничен папками мода, модули Node.js заменены
безопасными аналогами, менеджеры плагинов и тем заменены своими, в utils/object.ts, api/contextmenu.ts
и ui/modals.ts добавлены проверки на отсутствующие модули. Сборка описана в compat/build.mjs.

Заголовки меню набраны шрифтом Prata (SIL Open Font License 1.1, fonts/OFL-prata.txt).

CrystalDiscord не связан с BetterDiscord и Discord.
