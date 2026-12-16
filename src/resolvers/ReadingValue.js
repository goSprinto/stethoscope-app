import { GraphQLScalarType } from 'graphql'

// a reading's value goes out as read: seconds, a count, a version, on/off.
// Anything else is dropped rather than sent.
const MAX_LENGTH = 64

const asReadingValue = (value) => {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string') return value.length <= MAX_LENGTH ? value : null
  return null
}

const ReadingValue = new GraphQLScalarType({
  name: 'ReadingValue',
  description: 'A number, string or boolean',
  serialize: asReadingValue,
  parseValue: asReadingValue,
  parseLiteral (ast) {
    return asReadingValue(ast.value)
  }
})

export default ReadingValue
