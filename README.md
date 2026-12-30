<h1 align="center">Obsidian Tasks</h1>

<p align="center">Task management for the <a href="https://obsidian.md/">Obsidian</a> knowledge base.</p>

<p align="center"><a href="https://publish.obsidian.md/tasks/">User Guide</a> - <a href="https://publish.obsidian.md/tasks-contributing/">Contributing Guide</a> - <a href="https://github.com/orgs/obsidian-tasks-group/projects/4/views/1">Roadmap</a></p>

Track tasks across your entire vault. Query them and mark them as done wherever you want. Supports due dates, recurring tasks (repetition), done dates, sub-set of checklist items, and filtering.

_You can toggle the task status in any view or query and it will update the source file._

## Изменения в версии 8.6.7

[Журнал изменений](CHANGELOG.md)

### Как найти одну задачу среди повторов

В быстром поиске нажмите **Свернуть повторы**. Например, если вы скопировали один пункт в 37 ежедневных заметок, в результатах появится одна строка с 37 источниками. Нажмите Enter и выберите нужную заметку по пути и номеру строки. Кнопка **Изменить** относится только к выбранному пункту. Если источников больше 50, переключайте страницы кнопками «Следующие» и «Предыдущие».

Поиск сначала применяет фильтры. В одну группу попадают только совпадающие строки Markdown с одинаковыми параметрами задачи. Различия в статусе, сроках, тегах или идентификаторах сохраняют отдельные строки. При новом открытии поиска повторы снова видны.

### Как сделать список для шаблона

1. Откройте «Вставить или настроить список задач» и нажмите **Из заметки со списком**. Этот выбор заменит выбор конкретных файлов.
2. Выберите «Незавершённые» и «Любой срок». Вставьте список в шаблон.
3. Создайте по нему две заметки. В каждой отобразятся только её собственные задачи, даже если у заметок одинаковые имена в разных папках.

Для такого списка нужна приватная сборка Tasks 8.6.7 или новее на каждом устройстве. Строка `path regex matches /^{{query.file.pathRegex}}$/` учитывает полный путь и специальные символы. JavaScript включать не нужно. Чтобы копия всегда показывала задачи исходного файла, выберите **Именно этот файл**.

### Как собрать задачи по встречам

Откройте «Вставить или настроить список задач». Нажмите «Именно этот файл», выберите статус «Незавершённые» и оставьте «Любой срок». В разделе «Вид и порядок» выберите группировку «По заголовку раздела». Каждая задача попадёт под ближайший заголовок. Если у встреч одинаковые заголовки, их пункты могут оказаться в одной группе.

В предпросмотре под задачей видны заметка, номер строки и заголовок раздела, если они известны. Когда первые примеры повторяются и в списке есть другие строки, «Показать разные названия» меняет только примеры. Ограничение количества задач продолжает действовать. «Вернуть первые примеры» восстанавливает исходную подборку. Для большого списка с группировкой сначала нажмите «Посчитать итог».

### Как увидеть задачи на ближайшую неделю

Для недельного плана в поле «Общий срок» выберите «Ближайшие 7 дней, включая сегодня». Если сегодня 30 декабря, в список попадут сроки с 30 декабря по 5 января включительно. Завтра обе границы сдвинутся на один день. Просроченные задачи и задачи без срока в этот период не попадают.

Чтобы вместе с ближайшими сроками видеть и задачи без срока, оставьте общий срок без ограничения. Добавьте группу «Хотя бы одно». Для первого условия выберите «Срок» → «Ближайшие 7 дней, включая сегодня», для второго — «Срок» → «Без даты». В заметке сохранится обычный блок Tasks.

```tasks
not done
((due today ... in 6 days) OR (no due date))
```

### Как перейти к связанной карточке

В быстром поиске нажмите «На доску». Если исходная задача связана с несколькими досками, Kanban 2.3.8 покажет их пути. Выберите нужную доску или нажмите Esc, чтобы вернуться в поиск.

### Как настроить Tasks

В настройках Obsidian выберите Tasks. Кнопки «Ввод», «Поиск», «Даты» и «Формат и статусы» оставляют на экране одну группу. «Все» возвращает весь список. Поиск по настройкам работает во всех группах. Очистка строки или Esc возвращает выбранную группу.

Параметры быстрого поиска можно менять здесь и прямо в поиске через «Настройки». Они общие для хранилища. Режим «По запросу» учитывает глобальный запрос. Глобальный фильтр действует и в режиме «Все задачи».

В редакторе откройте «Настроить поля». Отметьте поля, которые хотите видеть, и нажмите «Применить». Скрытые поля сохраняют значения. «Отмена» оставляет прежний набор полей. Если сохранить выбор не удалось, повторите попытку в том же окне.

### Как работать с задачей

Начните с названия. Дату работы задайте в «Запланировано», крайний срок в «Срок». Выберите «Сегодня», «Завтра» или дату в календаре. Дополнительные поля находятся в раскрываемых разделах. Посмотреть и изменить состав полей можно через «Настроить поля».

В быстром поиске выберите результат стрелками. Enter открывает задачу в заметке. Tab переводит фокус на действия выбранной строки, ← и → перемещают его между кнопками. Enter на кнопке запускает действие. Esc возвращает из действий в поиск, ещё одно нажатие закрывает окно.

«Изменить» открывает форму. «Дополнить» позволяет добавить запись к задаче. Если есть подходящая карточка Kanban, в поиске доступна кнопка «На доску».

### Другие возможности сборки

- **Редактирование** сверяет текст и расположение задачи. Если источник изменился, форма сохраняет правки в открытом окне и даёт скопировать черновик. При двух одинаковых строках сначала сделайте нужную задачу отличимой. Перед записью связанных задач сохраняется возможность проверенного отката.
- **Зависимости** разделены на то, что требуется сделать раньше, и задачи, ожидающие текущую. Стрелки меняют выбор, Enter добавляет выбранную задачу. Esc сначала закрывает результаты поиска.
- **Быстрый поиск** показывает статус текстом. Enter открывает строку в заметке. «Показать на доске» в поиске и планировании доступно с парной сборкой Kanban для задач верхнего уровня. При неоднозначном совпадении окно остаётся открытым.
- **Фильтр запроса** сначала ищет среди показанных задач. Для поиска за пределами лимита введите текст и выберите «Искать до лимита». Остальные ограничения запроса действуют. Очистка фильтра возвращает обычную выдачу.
- **Перенос даты** на узкой панели находится в меню «Ещё». Проверьте поле, текущую и будущую даты перед выбором. Дата, полученная из названия файла, подписана в форме, поиске и планировании.

## Доработки в этой версии

Приватная сборка **8.6.7** основана на Tasks 8.6.0. [Актуальный установщик для Windows](https://github.com/MrRazull/Tasks-obsidian-actually/releases/latest/download/Install-Tasks.exe)

При одновременном вводе в нескольких строках автодата и время сохраняют все курсоры. Дальнейший ввод продолжится в тех же строках.

- **Быстрый ввод**. Наберите `/задача` или начните строку с `- [ ]` и пробела. Команда **Вставить строку задачи** доступна в палитре.
- **Дата и время создания**. В **Настройки → Tasks → Быстрый ввод и даты** включите **Дата создания при вводе** и **Добавлять время создания**. Дата и время появятся с первым символом названия. Если следующую задачу создал Enter, Tasks использует время нажатия.
- **Форма задачи и поиск**. Команда **Tasks: Create or edit task** открывает компактную форму. Параметры быстрого поиска доступны в настройках и в окне поиска.
- **Планирование и правки**. Используйте **Планирование задач**, **Предпросмотр запроса** или **Инспектор целостности** из палитры команд.

Для сборки выполните `yarn` и `yarn build` с Node.js 22.12 или новее. Obsidian загружает файлы `main.js`, `manifest.json` и `styles.css`.

---

For changes in each release, please check the releases page: <https://github.com/obsidian-tasks-group/obsidian-tasks/releases>

---

## Screenshots

- _All screenshots assume the [global filter](https://publish.obsidian.md/tasks/Getting+Started/Global+Filter) `#task` which is not set by default (see also [installation](https://publish.obsidian.md/tasks/Installation/Installation))._
- _The theme is default Obsidian theme._

![ACME Tasks](https://github.com/obsidian-tasks-group/obsidian-tasks/raw/main/docs/images/acme.png)
The `ACME` note has some tasks.

![Important Project Tasks](https://github.com/obsidian-tasks-group/obsidian-tasks/raw/main/docs/images/important_project.png)
The `Important Project` note also has some tasks.

![Tasks Queries](https://github.com/obsidian-tasks-group/obsidian-tasks/raw/main/docs/images/tasks_queries.png)
The `Tasks` note gathers all tasks from the vault and displays them using queries.

![Create or Edit Modal](https://github.com/obsidian-tasks-group/obsidian-tasks/raw/main/docs/images/modal.png)
The `Tasks: Create or edit` command helps you when editing a task.

## Installation

### Установка этой сборки в Windows

Запустите скачанный EXE. Если установщик найдёт одно хранилище, он сразу установит Tasks. Если вариантов несколько, выберите нужный. Путь можно вставить вручную. [Скачать Install-Tasks.exe](https://github.com/MrRazull/Tasks-obsidian-actually/releases/latest/download/Install-Tasks.exe)

При первой установке включите **Tasks** в **Настройки → Сторонние плагины**. После обновления перезапустите Obsidian. Настройки и состояние включения сохраняются, заменённые файлы копируются в %LOCALAPPDATA%\Obsidian Plugin Backups.

1. Check the settings. It makes sense to set the global filter early on (if you want one).
2. Replace the "Toggle checkbox status" hotkey with "Tasks: Toggle Done".
    - I recommend you remove the original toggle hotkey and set the "Tasks" toggle to `Ctrl + Enter` (or `Cmd + Enter` on a mac).

## Getting Started

### Write some tasks

Create a few tasks in a Markdown note in your vault. For example:

```text
- [ ] Something non-important, with no date
- [ ] Remember to do that important thing - with a due date 📅 2022-12-17
- [ ] Send Kate a birthday card - with a scheduled date 🔁 every January on the 4th ⏳ 2023-01-04
```

Find out more in [Getting Started](https://publish.obsidian.md/tasks/Getting+Started/Getting+Started), and its sub-sections.

### Create your first Tasks search

And then write a Tasks search block somewhere in your Obsidian vault, to find the tasks that are interesting.

Here is an example that shows a few different features. View it in Reading or Live Preview modes to see the results.

````text
```tasks
# Only tasks that are not done, that is, which begin like this (but without the quotes):
#   '- [ ] ' or
#   '* [ ] ' or
#   '1. [ ] '
# Indented tasks are supported, but only single-line tasks.
not done

# Tasks due today or earlier:
due before tomorrow

# Restrict to at most 100 tasks.
# If you ask Tasks to display many hundreds or thousands of tasks,
# Obsidian's editing performance really slows down.
limit 100

# Group and sort the output:
group by filename
sort by due reverse
sort by description

# Optionally, ask Tasks to explain how it interpreted this query:
explain
```
````

Find out more in [Queries](https://publish.obsidian.md/tasks/Queries/Queries), and its sub-sections.

## Documentation

For user documentation, please check [https://publish.obsidian.md/tasks/](https://publish.obsidian.md/tasks/).

## Development

Clone the repository, run `yarn` to install the dependencies, and run `yarn dev` to compile the plugin and watch file changes.

Для сборки установщика выполните в корне репозитория.

```powershell
npm run build
.\installer\windows\build.ps1 -BundleDir . -OutputPath ..\Install-Tasks.exe
```

Then see [the Contributing Guide](https://publish.obsidian.md/tasks-contributing).

## Donations

The plugin is completely free to use, and very willingly developed and supported by Clare Macrae since May 2022.

If you have particularly been helped by the Tasks plugin and wish to support it, please see the following link.

- <https://github.com/sponsors/claremacrae>

Donations will go towards my computing costs and licenses for development tools that I use for productivity.

Thank you 🙏.

## Конструктор запросов Tasks

В редакторе заметки поставьте курсор на нужной строке. Вызовите **Вставить или настроить список задач** из контекстного меню или палитры команд. Если строка занята, список появится под ней.

1. В разделе **Где искать** выберите заметки или оставьте поиск по всему хранилищу. В разделе **Какие задачи показать** задайте статус и срок.
2. Нажмите **Добавить условие**, выберите свойство, правило и значение. Для сочетаний откройте **Добавить группу или исключение**. Условия верхнего уровня действуют вместе. Внутри группы можно выбрать **Все условия**, **Хотя бы одно** или **Ни одно**. Для общего исключения есть **Исключить из всего списка**.
3. В разделе **Вид и порядок** задайте сортировку, группировку или лимит. При большом списке предпросмотр сначала может показать число совпадений до раскладки. Кнопка **Посчитать итог** пересчитает число задач с учётом группировки и лимитов.
4. Сверьте краткую сводку и примеры. В ней раздельно видны условия списка, общее исключение и фильтры из свойств заметки. На узкой панели есть переходы **Предпросмотр** и **К условиям**. Нажмите **Вставить список** или Ctrl+Enter (на Mac ⌘+Enter). Список обновляется вместе с задачами.

Чтобы искать в конкретных заметках, нажмите **Выбрать заметки** и введите название или часть пути. Выберите один или несколько результатов. Стрелки переключают варианты, Enter добавляет заметку, Esc сворачивает поиск. Кнопка **Именно этот файл** добавляет открытую заметку. Список задач включает любую из выбранных заметок и учитывает остальные условия. После перемещения или переименования заметки выберите её по новому пути.

Для правки нажмите **Настроить список задач** на панели списка или вызовите команду, когда курсор находится внутри блока Tasks. **Очистить фильтры** создаёт черновик без фильтров. Сразу после очистки можно вернуть предыдущие условия. Дополнительные строки сохраняются. Сложные и повторяющиеся правила можно проверить в разделе **Текст запроса**. Если в блоке, свойствах заметки или общих настройках есть пользовательские выражения, шаблоны либо неподдерживаемые инструкции, конструктор пропустит автоматический предпросмотр. Список в заметке обрабатывается обычным движком Tasks. Если исходный текст изменился, откройте конструктор заново.

### Связь с Kanban

Обычные задачи в заметках остаются в Tasks. Для показа конкретной задачи на доске выберите **Связать с доской** в поиске, планировании, меню задачи или редакторе. Укажите колонку и подтвердите выбор. Затем **На доску** открывает уже связанную карточку. Нужна совместимая сборка Kanban.
