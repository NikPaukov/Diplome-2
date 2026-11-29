import { Types } from 'mongoose';
import { connectDb } from './db';
import { logger } from './lib/logger';
import { userFromDevEmail } from './modules/access/service';
import { deleteCourse } from './modules/courses/service';
import { Chunk } from './models/chunk';
import { Course } from './models/course';
import { LearnerProfile } from './models/learner-profile';
import { Mastery } from './models/mastery';
import { Module } from './models/module';
import { Resource } from './models/resource';
import { SourceDocument } from './models/source-document';

export const FIXTURE_COURSE_ID = new Types.ObjectId('65a000000000000000000001');

/** Inserts a complete "ready" course (all resource types, code in Python and JavaScript, citations, two topics) for `owner`. */
export async function seedFixtureCourse(owner: Types.ObjectId, courseId = new Types.ObjectId()) {
  const profile = await LearnerProfile.create({
    user: owner,
    topic: 'Основи Python',
    goal: 'Навчитися писати невеликі скрипти для автоматизації рутинних задач',
    level: 'beginner',
    hoursPerWeek: 4,
    weeks: 4,
    language: 'uk',
  });
  const course = await Course.create({
    _id: courseId,
    owner,
    profile: profile._id,
    title: 'Основи Python',
    language: 'uk',
    topics: [
      { id: 't1', title: 'Змінні та типи даних' },
      { id: 't2', title: 'Умови та цикли' },
    ],
    status: 'ready',
    targetMastery: 0.8,
    grounded: true,
  });

  const source = await SourceDocument.create({
    course: course._id,
    origin: 'web',
    title: 'An Informal Introduction to Python',
    url: 'https://docs.python.org/3/tutorial/introduction.html',
    summary: 'Розділ офіційного підручника Python про числа, рядки та перші кроки в інтерпретаторі.',
    status: 'indexed',
    chunkCount: 2,
  });
  const [numbers, strings] = await Chunk.create([
    {
      course: course._id,
      source: source._id,
      order: 0,
      text: 'The interpreter acts as a simple calculator. Integers such as 2 or 20 have type int, numbers with a fractional part such as 5.0 or 1.6 have type float. Division (/) always returns a float.',
    },
    {
      course: course._id,
      source: source._id,
      order: 1,
      text: 'Strings can be enclosed in single or double quotes. They can be concatenated with the + operator and repeated with *. The equal sign (=) is used to assign a value to a variable.',
    },
  ]);

  const [m1, m2] = await Module.create([
    {
      course: course._id,
      order: 1,
      title: 'Змінні та базові типи даних',
      status: 'open',
      objectives: [
        { id: 'o1', text: 'Пояснити, що таке змінна, і створити її за допомогою присвоєння', topic: 't1' },
        { id: 'o2', text: 'Розрізняти типи int, float, str і bool та перетворювати значення між ними', topic: 't1' },
      ],
    },
    {
      course: course._id,
      order: 2,
      title: 'Умови та цикли',
      objectives: [
        { id: 'o3', text: 'Записувати розгалуження за допомогою if / elif / else', topic: 't2' },
        { id: 'o4', text: 'Використовувати цикли for і while для повторення дій', topic: 't2' },
      ],
    },
  ]);

  const base = { course: course._id };
  await Resource.create([
    {
      ...base,
      module: m1._id,
      order: 1,
      type: 'lecture',
      objectives: ['o1', 'o2'],
      content: {
        markdown: [
          '## Змінні',
          'Змінна — це ім’я, за яким програма звертається до значення. Значення присвоюють знаком `=`: `width = 20` [2].',
          '',
          '## Типи даних',
          'Цілі числа мають тип `int`, числа з дробовою частиною — `float`. Ділення `/` завжди повертає `float`: `7 / 2` дає `3.5` [1].',
          'Рядки (`str`) записують в одинарних або подвійних лапках і поєднують оператором `+` [2]. Логічний тип `bool` має два значення: `True` і `False`.',
          '',
          'Перетворення між типами: `int("42")`, `str(3.5)`, `float("2")`.',
        ].join('\n'),
        citations: [
          { n: 1, chunkId: numbers.id },
          { n: 2, chunkId: strings.id },
        ],
      },
    },
    {
      ...base,
      module: m1._id,
      order: 2,
      type: 'mcq',
      objectives: ['o2'],
      content: {
        question: 'Який тип має значення виразу `7 / 2` у Python 3?',
        options: ['int', 'float', 'str', 'bool'],
        correct: [1],
        multiple: false,
        explanation: 'Оператор `/` завжди виконує ділення з дробовою частиною і повертає `float` — тут `3.5`.',
      },
    },
    {
      ...base,
      module: m1._id,
      order: 3,
      type: 'open',
      objectives: ['o1', 'o2'],
      content: {
        question: 'Поясніть, чому `"5" + "5"` дає `"55"`, а `5 + 5` дає `10`. Як отримати `10` з двох рядків `"5"`?',
        rubric: [
          { criterion: 'Пояснено різницю між рядками та числами для оператора +', maxPoints: 2 },
          { criterion: 'Наведено перетворення через int()', maxPoints: 1 },
        ],
      },
    },
    {
      ...base,
      module: m1._id,
      order: 4,
      type: 'code',
      objectives: ['o2'],
      content: {
        statement:
          'Для порівняння з Python: у JavaScript оператор `+` теж склеює рядки. Напишіть функцію `addStrings(a, b)`, яка отримує два числа, записані рядками, і повертає їхню **суму як число**.',
        language: 'javascript',
        entrypoint: 'addStrings',
        starterCode: 'function addStrings(a, b) {\n  // ваш код\n}\n',
        solution: 'function addStrings(a, b) {\n  return Number(a) + Number(b);\n}\n',
        tests: [
          { name: 'додатні числа', args: ['2', '3'], expected: 5, hidden: false },
          { name: 'від’ємне число', args: ['10', '-4'], expected: 6, hidden: false },
          { name: 'нулі', args: ['0', '0'], expected: 0, hidden: false },
          { name: 'дробове число', args: ['1.5', '2'], expected: 3.5, hidden: true },
          { name: 'обидва від’ємні', args: ['-1', '-1'], expected: -2, hidden: true },
          { name: 'сотні', args: ['100', '200'], expected: 300, hidden: true },
        ],
      },
    },
    {
      ...base,
      module: m2._id,
      order: 1,
      type: 'lecture',
      objectives: ['o3', 'o4'],
      content: {
        markdown: [
          '## Розгалуження',
          'Інструкція `if` виконує блок коду, лише якщо умова істинна. Додаткові умови перевіряє `elif`, а `else` спрацьовує, коли жодна умова не виконалась.',
          '',
          '## Цикли',
          'Цикл `for` проходить по елементах послідовності: `for n in [1, 2, 3]: print(n)`. Цикл `while` повторює блок, доки умова істинна. Тіло циклу виділяють відступом.',
        ].join('\n'),
        citations: [],
      },
    },
    {
      ...base,
      module: m2._id,
      order: 2,
      type: 'mcq',
      objectives: ['o4'],
      content: {
        question: 'Які з наведених ключових слів створюють цикл у Python?',
        options: ['for', 'while', 'if', 'repeat'],
        correct: [0, 1],
        multiple: true,
        explanation: 'Цикли в Python задають `for` і `while`; `if` — це розгалуження, а `repeat` у Python немає.',
      },
    },
    {
      ...base,
      module: m2._id,
      order: 3,
      type: 'practice',
      objectives: ['o3'],
      content: {
        statement:
          'Опишіть словами або псевдокодом програму, яка за віком користувача виводить «дитина» (до 12), «підліток» (12–17) або «дорослий» (18+). Вкажіть, які гілки if / elif / else знадобляться.',
        rubric: [
          { criterion: 'Правильно визначено межі трьох вікових груп', maxPoints: 2 },
          { criterion: 'Використано if / elif / else без зайвих перевірок', maxPoints: 2 },
        ],
      },
    },
    {
      ...base,
      module: m2._id,
      order: 4,
      type: 'code',
      objectives: ['o3', 'o4'],
      content: {
        statement: 'Напишіть функцію `count_even(numbers)`, яка повертає кількість парних чисел у списку.',
        language: 'python',
        entrypoint: 'count_even',
        starterCode: 'def count_even(numbers):\n    # ваш код\n    pass\n',
        solution: 'def count_even(numbers):\n    count = 0\n    for n in numbers:\n        if n % 2 == 0:\n            count += 1\n    return count\n',
        tests: [
          { name: 'змішаний список', args: [[1, 2, 3, 4]], expected: 2, hidden: false },
          { name: 'порожній список', args: [[]], expected: 0, hidden: false },
          { name: 'лише непарні', args: [[1, 3, 5]], expected: 0, hidden: false },
          { name: 'від’ємні числа', args: [[-2, -1, 0]], expected: 2, hidden: true },
          { name: 'лише парні', args: [[2, 4, 6, 8]], expected: 4, hidden: true },
          { name: 'один елемент', args: [[7]], expected: 0, hidden: true },
        ],
      },
    },
  ]);

  await Mastery.create([
    { user: owner, course: course._id, topic: 't1', probability: 0.55 },
    { user: owner, course: course._id, topic: 't2', probability: 0.3 },
  ]);
  return course;
}

if (import.meta.main) {
  const stopDb = await connectDb();
  const user = await userFromDevEmail('dev@example.com');
  await deleteCourse(FIXTURE_COURSE_ID); // re-running replaces the fixture instead of duplicating it
  await seedFixtureCourse(user._id, FIXTURE_COURSE_ID);
  logger.info(`Seeded course ${FIXTURE_COURSE_ID} for ${user.email}`);
  await stopDb();
}
