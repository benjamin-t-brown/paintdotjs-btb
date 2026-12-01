# Reference material (not tracked)

Put the user's original Paint.NET install files here (for example `reference/paintdotnet-5.x/*.dll`)
and any decompiled source the lead produces (for example `reference/decompiled/<assembly>/`).
Everything in this folder except this README is ignored by git and must not be committed, bundled or
linked from the app. Workers read it for algorithms and behavior only; see agent/RULES.md.

## Current contents

- `dlls/`: the user's plugin pack (35 BoltBait DLLs, from `~/Downloads/extensions.zip`).
- `decompiled/<Dll>/`: ILSpy output (`ilspycmd -p`), one C# project per DLL.

Regenerate with ilspycmd 8.2 on .NET 8 (installed in `~/.dotnet`; the tool targets .NET 6, so roll it forward):

```
export DOTNET_ROOT=~/.dotnet PATH=~/.dotnet:~/.dotnet/tools:$PATH DOTNET_ROLL_FORWARD=Major
ilspycmd -p -o reference/decompiled/<Dll> reference/dlls/<Dll>.dll
```
