# FoodBees

__*Website Overview*__
(Click the picture below)
[![Watch the website overview](https://s5.gifyu.com/images/SRDUo.png)](https://youtu.be/WWkuMtKqTQg)

## Node.js LTS configuration

This project does not ship a heavy Node toolchain, but to standardize local tooling use the latest Node.js LTS.

- Use `nvm` to install and use the latest LTS:

```bash
nvm install --lts
nvm use --lts
```

- The repository includes `.nvmrc` and `.node-version` set to `lts/*` and a GitHub Actions workflow that uses `lts/*`.
