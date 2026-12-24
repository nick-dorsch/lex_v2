import { describe, expect, it } from 'vitest';

import { LANGUAGES } from '@/core/language';
import { normalizeWord, splitSentences, tokenize } from '.';

const split = (text: string) => splitSentences(text, LANGUAGES.es);
/** Asserts the split and, implicitly, that no text is lost: input is the sentences joined. */
const expectSentences = (...sentences: string[]) => expect(split(sentences.join(' '))).toEqual(sentences);

describe('normalizeWord', () => {
  it.each([
    ['Corazón', 'corazón'],
    ['corazo\u0301n', 'corazón'],
    ['ÁRBOL', 'árbol'],
    ["'hola'", 'hola'],
    ['-dijo-', 'dijo'],
    ['L’Homme', "l'homme"],
    ['franco\u2011español', 'franco-español'],
    ['cora\u00ADzón', 'corazón'],
  ])('%s -> %s', (surface, key) => expect(normalizeWord(surface)).toBe(key));

  it('keeps accents distinctive', () => expect(normalizeWord('sí')).not.toBe(normalizeWord('si')));
});

describe('tokenize', () => {
  const texts = (s: string) => tokenize(s).map((t) => t.text);
  const words = (s: string) => tokenize(s).filter((t) => t.isWord).map((t) => t.text);

  it('separates punctuation from words', () => {
    expect(texts('—¿Qué tal, Sr. García?')).toEqual(['—¿', 'Qué', 'tal', ',', 'Sr', '.', 'García', '?']);
  });

  it('reports offsets, keys and spacing gaps', () => {
    expect(tokenize('Sí, señor')).toEqual([
      { text: 'Sí', start: 0, end: 2, isWord: true, normalized: 'sí' },
      { text: ',', start: 2, end: 3, isWord: false, normalized: null },
      { text: 'señor', start: 4, end: 9, isWord: true, normalized: 'señor' },
    ]);
  });

  it('keeps internal apostrophes and hyphens, not dashes', () => {
    expect(words("l'homme bien-aimé d’abord")).toEqual(["l'homme", 'bien-aimé', 'd’abord']);
    expect(words('—Hola —dijo Juan—. Adiós—dijo')).toEqual(['Hola', 'dijo', 'Juan', 'Adiós', 'dijo']);
    expect(words("pa' qué -sí-")).toEqual(['pa', 'qué', 'sí']);
  });

  it('does not treat numbers as vocabulary', () => {
    expect(texts('En 1.000.000 o 3,14 casas.')).toEqual(['En', '1.000.000', 'o', '3,14', 'casas', '.']);
    expect(words('El 2º piso, n.º 5, siglo XX, 4x4, 1936.')).toEqual(['El', 'piso', 'n', 'siglo', 'XX']);
  });

  it('handles decomposed accents and other alphabets', () => {
    expect(words('corazo\u0301n Война Ελλάδα')).toEqual(['corazo\u0301n', 'Война', 'Ελλάδα']);
  });

  it('covers every non-space character exactly once', () => {
    const sentence = '«¡Ay!», gritó 👩‍👧 (él)… l’été 2.º — 50 % \u00ADfin\u0301.';
    let end = 0;
    for (const token of tokenize(sentence)) {
      expect(sentence.slice(end, token.start).trim()).toBe('');
      expect(sentence.slice(token.start, token.end)).toBe(token.text);
      end = token.end;
    }
    expect(end).toBe(sentence.length);
  });

  it('returns nothing for blank input', () => expect(tokenize('  ')).toEqual([]));
});

describe('splitSentences', () => {
  it('splits narrative prose', () => {
    expectSentences(
      'La casa estaba en silencio.',
      'Desde la ventana, Elena miraba caer la lluvia sobre los tejados del pueblo; nadie había vuelto a preguntar por ella.',
      '¿Cuánto tiempo había pasado?',
      '¡Diez años, nada menos!',
      'Y sin embargo recordaba cada palabra.',
    );
  });

  it('trims, collapses whitespace and drops empties', () => {
    expect(split('  Llegó\n tarde.   Se\u00A0fue. ')).toEqual(['Llegó tarde.', 'Se fue.']);
    expect(split(' \n ')).toEqual([]);
  });

  it('keeps text without terminal punctuation whole', () => {
    expect(split('Capítulo primero')).toEqual(['Capítulo primero']);
    const long = Array(80).fill('palabra').join(' ');
    expect(split(long)).toEqual([long]);
  });

  describe('dialogue', () => {
    it('keeps the speech tag with the speech', () => {
      expectSentences('—Hola —dijo Juan—.', '¿Qué tal?');
      expectSentences('—¿Adónde vas? —preguntó la mujer sin levantar la vista.', '—Al río.');
      expectSentences('—¡No puede ser! —gritó Tomás—.', '¡Si lo vi ayer mismo!');
      expectSentences('—No lo sé... —murmuró ella, y cerró la puerta.');
    });

    it('splits before narration that starts a new sentence', () => {
      expectSentences('—No lo sé.', '—Juan se encogió de hombros—.', 'Pregúntale a tu hermano.');
    });

    it('splits a dash that follows without a space', () => {
      expect(split('—Querida Remedios—añadió.—Hemos hecho todo lo posible.')).toEqual([
        '—Querida Remedios—añadió.',
        '—Hemos hecho todo lo posible.',
      ]);
    });

    it('keeps exclamations that carry on in lowercase', () => {
      expectSentences('Todo podría arreglarse; pero ¡ay! le ama como ama el pecador al demonio.');
      expectSentences('¿Vendrás mañana?, ¿o prefieres el lunes? ¿o nunca?');
    });
  });

  it('attaches closing quotes and brackets', () => {
    expectSentences('«No volveré jamás.»', 'Eso dijo.');
    expectSentences('“¿Quién es?”', 'Nadie contestó.');
    expectSentences('"Vete."', '"No quiero."');
    expectSentences('(Era ya de noche.)', 'Salimos.');
    expectSentences('Me preguntó: «¿Vienes?».', 'Le dije que no.');
    expectSentences('«¿Vienes?», me preguntó Ana.');
    expectSentences('« Quoi ? »', 'Il partit.');
  });

  it('does not split after abbreviations', () => {
    expectSentences('El Sr. García y la Sra. Ruiz hablaron con el Dr. Pérez.', 'Luego se marcharon.');
    expectSentences('Lo sabe D. Inocencio y también Dña. Perfecta.');
    expectSentences('Véase la pág. 15 y el cap. 3 del libro.');
    expectSentences('Algunos animales, p. ej. Platero, entienden a su dueño.');
  });

  it('treats etc. as final only before a capital', () => {
    expectSentences('Compró pan, vino, etc.', 'Después volvió a casa.');
    expectSentences('Compró pan, vino, etc. y volvió a casa.');
  });

  it('does not split after initials', () => {
    expectSentences('Leía a J. R. R. Tolkien en la cama.', 'Le encantaba.');
    expectSentences('Viajó a los EE. UU. Mexicanos en 1920.');
  });

  it('handles numbers', () => {
    expectSentences('Había 1.000.000 de razones y pagó 3.50 pesos.', 'Nada más.');
    expectSentences('Aquello ocurrió en 1936.', 'La guerra acababa de empezar.');
    expectSentences('Se marchó llorando.', '20 minutos después volvió.');
    expectSentences('Vivía en el núm. 7 de la calle Mayor.');
  });

  it('keeps numbering with its heading', () => {
    expectSentences('1. El viaje');
    expectSentences('XIV. De lo que sucedió al caballero');
  });

  it('handles ellipses', () => {
    expectSentences('Quería decirle… que lo sentía.');
    expectSentences('Me falta valor... pero iré.');
    expectSentences('No volvió nunca...', 'Su madre aún lo espera.');
    expectSentences('Cayó, ¿eh? ... si la muchacha no le quisiera.');
    expectSentences('...Y entonces despertó.');
    expectSentences('El texto [...] sigue aquí.');
  });

  it('handles stacked and unspaced marks', () => {
    expectSentences('¡¿Cómo?!', 'No me lo creo.');
    expect(split('¡Ay!¡Qué dolor!')).toEqual(['¡Ay!', '¡Qué dolor!']);
  });

  it('never emits punctuation on its own', () => {
    expect(split('… ¿Quién? ...')).toEqual(['… ¿Quién? ...']);
  });
});
