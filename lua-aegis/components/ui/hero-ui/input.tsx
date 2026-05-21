'use client'

// - heroui v3 input + textarea + textfield + search-field - \\

/*
 * how to use
 * ----------
 * import alias: @hui-component/input
 *
 * [1] bare input
 *
 *   import { Input } from '@hui-component/input'
 *
 *   <Input placeholder="Enter text..." />
 *   <Input variant="outlined" fullWidth />
 *
 *   variant:   'outlined' | 'filled' | 'plain'
 *   fullWidth? — expand to container width
 *
 *
 * [2] textfield — label + input + helper/error
 *
 *   import { Textfield } from '@hui-component/input'
 *
 *   <Textfield>
 *     <Textfield.Label>Email</Textfield.Label>
 *     <Textfield.Input placeholder="you@example.com" />
 *     <Textfield.Description>We'll never share your email.</Textfield.Description>
 *   </Textfield>
 *
 *   with error:
 *   <Textfield isInvalid>
 *     <Textfield.Label>Password</Textfield.Label>
 *     <Textfield.Input type="password" />
 *     <Textfield.FieldError>Too short</Textfield.FieldError>
 *   </Textfield>
 *
 *
 * [3] textarea
 *
 *   import { TextArea } from '@hui-component/input'
 *
 *   <TextArea placeholder="Write something..." rows={4} />
 *
 *
 * [4] search field
 *
 *   import { SearchField } from '@hui-component/input'
 *
 *   <SearchField>
 *     <SearchField.Input placeholder="Search..." />
 *     <SearchField.ClearButton />
 *   </SearchField>
 *
 *
 * [5] input with group (prefix/suffix)
 *
 *   import { InputGroup, Input } from '@hui-component/input'
 *
 *   <InputGroup>
 *     <InputGroup.Addon>https://</InputGroup.Addon>
 *     <Input placeholder="domain.com" />
 *     <InputGroup.Addon>.com</InputGroup.Addon>
 *   </InputGroup>
 */

// !!! RE-EXPORTS !!! \\

export { Input }           from '@heroui/react'
export { TextArea }        from '@heroui/react'
export { TextField }      from '@heroui/react'
export { SearchField }     from '@heroui/react'
export { InputGroup }      from '@heroui/react'
export { inputVariants }   from '@heroui/react'
export type { InputVariants }  from '@heroui/react'

export type {
  InputProps,
  InputRootProps,
  TextAreaProps,
  TextAreaRootProps,
} from '@heroui/react'
