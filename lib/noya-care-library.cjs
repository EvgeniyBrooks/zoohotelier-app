'use strict';

const favorite = /избранн|закладк|зв[её]здочк/i;
const progress = /прогресс|не засч|не зач|пройден|просмотрен|не сохрани/i;
function libraryIssue(text) {
  return favorite.test(text) || (progress.test(text) && /урок|просмотр|прогресс|видео/i.test(text));
}
const normalize = value => value.toLowerCase().replace(/ё/g, 'е').replace(/[^а-яa-z0-9]+/g, ' ').trim();

async function checkLibrary({db, id, text, state}) {
  if (favorite.test(text)) state.libraryField = 'favorite';
  else if (progress.test(text)) state.libraryField = 'progress';
  const isFavorite = state.libraryField === 'favorite';
  const students = await db('students?select=id&telegram_id=eq.' + encodeURIComponent(id) + '&limit=1');
  if (!students.length) return 'В этом Telegram-аккаунте я не нашла профиль клуба. Вы открывали урок из этого же аккаунта?';
  const catalogs = {course:'lessons', club:'club_lessons', live:'course_live_streams'};
  const words = ' ' + normalize(text) + ' ';
  const lists = await Promise.all(Object.entries(catalogs).map(async ([type,table]) => {
    const items = await db(table + '?select=id,title&is_published=eq.true&limit=1000');
    return items.filter(item => item.title && words.includes(' ' + normalize(item.title) + ' ')).map(item => ({...item,type}));
  }));
  const matches = lists.flat().sort((a,b) => b.title.length-a.title.length);
  let lesson = matches[0];
  if (lesson && matches.some(other => other !== lesson && !normalize(lesson.title).includes(normalize(other.title)))) lesson = null;
  if (lesson && matches.filter(other => normalize(other.title) === normalize(lesson.title)).length > 1) lesson = null;
  if (!matches.length && /не помог|всё равно|провер(?:ь|ить) ещё|по-прежнему|погасла|осталась|включена|исчезла|не вижу|не появил/i.test(text)) lesson = state.libraryLesson;
  if (!lesson) {
    delete state.libraryLesson;
    return isFavorite ? 'Как называется урок, который вы добавляли в избранное? Пришлите название целиком, как в карточке. Проверю, сохранилась ли звёздочка в вашей библиотеке.' : 'Как называется урок? Пришлите название целиком, как в карточке. Проверю, есть ли у вас отметка о прохождении.';
  }
  state.libraryLesson = lesson;
  const student = encodeURIComponent(students[0].id);
  const material = encodeURIComponent(lesson.id);
  const [record] = await db('noya_material_state?select=favorited,completed&student_id=eq.' + student + '&material_type=eq.' + lesson.type + '&material_id=eq.' + material + '&limit=1');
  const title = '«' + lesson.title + '»';
  if (isFavorite) return record?.favorited ? title + ' уже есть в избранном вашего аккаунта. Откройте «Библиотека» → «Избранное». Видите его там?' : 'Проверила ' + title + '. В вашей библиотеке отметки «Избранное» пока нет. Нажмите звёздочку на карточке. Она осталась включённой или сразу погасла?';
  let passed = record?.completed;
  if (lesson.type === 'course' || lesson.type === 'live') {
    const [table,field] = lesson.type === 'course' ? ['course_lesson_completions','lesson_id'] : ['course_live_views','stream_id'];
    const rows = await db(table+'?select='+field+'&student_id=eq.'+student+'&'+field+'=eq.'+material+'&limit=1');
    if (Boolean(passed) !== Boolean(rows.length)) return 'У '+title+' расходятся отметки в библиотеке и в истории прохождения. Подскажите, где пропал результат — в карточке или в библиотеке?';
  }
  return passed ? title+' отмечен в вашей библиотеке как пройденный. На каком экране пропала отметка?' : 'У '+title+' в вашей библиотеке пока нет отметки о прохождении. До какого момента вы досмотрели видео и что появилось после просмотра?';
}
module.exports = {libraryIssue,checkLibrary};
