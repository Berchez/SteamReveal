import badWordsArr from './utils/badWords';
import getProfileComments from './utils/getProfileComments';

const escapeRegExp = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const BAD_WORD_PATTERNS = badWordsArr.map(
  (word) =>
    new RegExp(
      `(?<![\\p{L}\\p{N}_])${escapeRegExp(word)}(?![\\p{L}\\p{N}_])`,
      'gu',
    ),
);

const getBadCommentsScore = async (target: string): Promise<number> => {
  try {
    const allComments = await getProfileComments(target);
    const allCommentsText = allComments.map((comment) => comment.text);

    const totalScore = allCommentsText.reduce((total, comment) => {
      const normalized = comment.toLowerCase();

      const commentScore = BAD_WORD_PATTERNS.reduce((score, pattern) => {
        const matches = normalized.match(pattern);
        return score + (matches ? matches.length : 0);
      }, 0);

      return total + commentScore;
    }, 0);

    return totalScore;
  } catch (error) {
    console.error(
      `getBadCommentsScore - Internal server Error. It was fetching with these params: ${JSON.stringify({ target })}`,
      error,
    );
    return -1;
  }
};

export default getBadCommentsScore;
