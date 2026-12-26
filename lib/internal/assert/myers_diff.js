'use strict';

const {
  ArrayPrototypeJoin,
  ArrayPrototypePush,
  Int32Array,
  Int32ArrayBYTES_PER_ELEMENT,
  MathAbs,
  MathFloor,
  MathMin,
  StringPrototypeEndsWith,
  StringPrototypeTrimEnd,
} = primordials;

const {
  codes: {
    ERR_OUT_OF_RANGE,
  },
} = require('internal/errors');

const colors = require('internal/util/colors');

const kNopLinesToCollapse = 5;
const kOperations = {
  DELETE: -1,
  NOP: 0,
  INSERT: 1,
};

function areLinesEqual(actual, expected, checkCommaDisparity) {
  if (actual === expected) {
    return true;
  }
  if (checkCommaDisparity) {
    if (actual.length + 1 === expected.length) {
      return (actual + ',') === expected;
    }
    if (expected.length + 1 === actual.length) {
      return actual === (expected + ',');
    }
  }
  return false;
}

function myersDiff(actual, expected, checkCommaDisparity = false, maxTraceBytes = Infinity, colorize = false) {
  const actualLength = actual.length;
  const expectedLength = expected.length;
  const max = actualLength + expectedLength;

  if (max > 2 ** 31 - 1) {
    throw new ERR_OUT_OF_RANGE(
      'myersDiff input size',
      '< 2^31',
      max,
    );
  }

  if (max === 0) {
    return colorize ? '\n' : [];
  }

  let remainingSlots = MathFloor(maxTraceBytes / Int32ArrayBYTES_PER_ELEMENT);
  const minimumEdits = MathAbs(actualLength - expectedLength);
  if (remainingSlots < 1 || minimumEdits * (minimumEdits + 1) / 2 > remainingSlots) {
    return;
  }

  // Level d stores d + 1 diagonals, in increasing order. Store each
  // frontier once, and keep whole rows together in geometrically sized
  // buffers so growing the trace does not copy previous rows.
  let row = new Int32Array(MathMin(16, remainingSlots, (max + 1) * (max + 2) / 2));
  let rowStart = 0;
  let previous = row;
  let previousEnd = 0;
  let trace;

  for (let diffLevel = 0; diffLevel <= max; diffLevel++) {
    const rowLength = diffLevel + 1;
    let saveFrontier = true;
    if (rowStart + rowLength > row.length) {
      remainingSlots -= row.length;
      if (remainingSlots < rowLength) {
        // The last search level can still finish using the previous row.
        // The current frontier is only needed if the search continues.
        saveFrontier = false;
      } else {
        trace ??= [];
        ArrayPrototypePush(trace, [row, rowStart]);
        row = new Int32Array(MathMin(remainingSlots, row.length * 2));
        rowStart = 0;
      }
    }

    const previousStart = previousEnd - diffLevel;
    for (let i = 0, diagonalIndex = -diffLevel; i <= diffLevel; i++, diagonalIndex += 2) {
      const previousOffset = previous[previousStart + i - 1];
      const nextOffset = previous[previousStart + i];
      let x = i === 0 || (i !== diffLevel && previousOffset < nextOffset) ?
        nextOffset :
        previousOffset + 1;
      let y = x - diagonalIndex;

      while (
        x < actualLength &&
        y < expectedLength &&
        areLinesEqual(actual[x], expected[y], checkCommaDisparity)
      ) {
        x++;
        y++;
      }

      if (x >= actualLength && y >= expectedLength) {
        return backtrack(trace, previous, previousEnd, diffLevel, actual, expected, checkCommaDisparity, colorize);
      }
      if (saveFrontier) {
        row[rowStart + i] = x;
      }
    }
    if (!saveFrontier) {
      return;
    }
    rowStart += rowLength;
    previous = row;
    previousEnd = rowStart;
  }
}

function backtrack(trace, row, rowEnd, diffLevel, actual, expected, checkCommaDisparity, colorize) {
  let x = actual.length;
  let y = expected.length;
  let blockIndex = trace?.length ?? 0;
  const result = colorize ? undefined : [];
  let message = '';

  if (blockIndex > 0 && trace[blockIndex - 1][0] === row) {
    blockIndex--;
  }
  for (; diffLevel >= 0; diffLevel--) {
    let prevX = 0;
    let prevY = 0;
    if (diffLevel !== 0) {
      if (rowEnd === 0) {
        const block = trace[--blockIndex];
        row = block[0];
        rowEnd = block[1];
      }
      rowEnd -= diffLevel;
      const diagonalIndex = x - y;
      const offset = rowEnd + (diagonalIndex + diffLevel) / 2;
      const fromRight = diagonalIndex === -diffLevel ||
        (diagonalIndex !== diffLevel && row[offset - 1] < row[offset]);
      const prevDiagonalIndex = diagonalIndex + (fromRight ? 1 : -1);
      prevX = row[fromRight ? offset : offset - 1];
      prevY = prevX - prevDiagonalIndex;
    }

    while (x > prevX && y > prevY) {
      const actualItem = actual[x - 1];
      const value = checkCommaDisparity && !StringPrototypeEndsWith(actualItem, ',') ? expected[y - 1] : actualItem;
      if (colorize) {
        message = `${colors.white}${value}${colors.white}${message}`;
      } else {
        ArrayPrototypePush(result, [ kOperations.NOP, value ]);
      }
      x--;
      y--;
    }

    if (diffLevel > 0) {
      if (x > prevX) {
        const value = actual[--x];
        if (colorize) {
          message = `${colors.green}${value}${colors.white}${message}`;
        } else {
          ArrayPrototypePush(result, [ kOperations.INSERT, value ]);
        }
      } else {
        const value = expected[--y];
        if (colorize) {
          message = `${colors.red}${value}${colors.white}${message}`;
        } else {
          ArrayPrototypePush(result, [ kOperations.DELETE, value ]);
        }
      }
    }
  }

  return colorize ? `\n${message}` : result;
}

function printReplacementDiff(actual, expected, operator) {
  let message = '';
  if (actual.length !== 0) {
    const partial = operator === 'partialDeepStrictEqual';
    const prefix = partial ?
      `${colors.gray}${colors.hasColors ? ' ' : '+'}` :
      `${colors.green}+${colors.white}`;
    const suffix = partial ? colors.white : '';
    message = `${prefix} ${ArrayPrototypeJoin(actual, `${suffix}\n${prefix} `)}${suffix}\n`;
  }
  if (expected.length !== 0) {
    const prefix = `${colors.red}-${colors.white}`;
    message += `${prefix} ${ArrayPrototypeJoin(expected, `\n${prefix} `)}`;
  }
  return `\n${StringPrototypeTrimEnd(message)}`;
}

function printSimpleMyersDiff(actual, expected, maxTraceBytes) {
  return myersDiff(actual, expected, false, maxTraceBytes, true);
}

function printMyersDiff(diff, operator) {
  let message = '';
  let skipped = false;
  let nopCount = 0;

  for (let diffIdx = diff.length - 1; diffIdx >= 0; diffIdx--) {
    const { 0: operation, 1: value } = diff[diffIdx];
    const previousOperation = diffIdx < diff.length - 1 ? diff[diffIdx + 1][0] : null;

    // Avoid grouping if only one line would have been grouped otherwise
    if (previousOperation === kOperations.NOP && operation !== previousOperation) {
      if (nopCount === kNopLinesToCollapse + 1) {
        message += `${colors.white}  ${diff[diffIdx + 1][1]}\n`;
      } else if (nopCount === kNopLinesToCollapse + 2) {
        message += `${colors.white}  ${diff[diffIdx + 2][1]}\n`;
        message += `${colors.white}  ${diff[diffIdx + 1][1]}\n`;
      } else if (nopCount >= kNopLinesToCollapse + 3) {
        message += `${colors.blue}...${colors.white}\n`;
        message += `${colors.white}  ${diff[diffIdx + 1][1]}\n`;
        skipped = true;
      }
      nopCount = 0;
    }

    if (operation === kOperations.INSERT) {
      if (operator === 'partialDeepStrictEqual') {
        message += `${colors.gray}${colors.hasColors ? ' ' : '+'} ${value}${colors.white}\n`;
      } else {
        message += `${colors.green}+${colors.white} ${value}\n`;
      }
    } else if (operation === kOperations.DELETE) {
      message += `${colors.red}-${colors.white} ${value}\n`;
    } else if (operation === kOperations.NOP) {
      if (nopCount < kNopLinesToCollapse) {
        message += `${colors.white}  ${value}\n`;
      }
      nopCount++;
    }
  }

  message = message.trimEnd();

  return { message: `\n${message}`, skipped };
}

module.exports = { myersDiff, printMyersDiff, printSimpleMyersDiff, printReplacementDiff };
